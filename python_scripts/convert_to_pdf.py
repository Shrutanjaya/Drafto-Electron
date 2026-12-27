#!/usr/bin/env python3
"""
DOCX to PDF Converter.

On Windows this drives Microsoft Word directly via COM (pywin32) with hardening
that clears the most common failure modes behind the cryptic
"Conversion failed: Open.SaveAs" error:
  - a stray/locked WINWORD.EXE left over from a previous automation crash,
  - Word startup modal dialogs (activation, "Safe Mode" recovery, "first run"),
    which silently block the SaveAs COM call,
  - a corrupted/automation-hostile default profile.
It disables alerts, runs Word invisibly, retries once after terminating only the
spawned automation Word instance (never pre-existing user Word windows), and
emits a plain-language error if Word genuinely can't be driven (at which point
the caller falls back to bundled LibreOffice).

If pywin32 is unavailable it falls back to the docx2pdf library.

Usage:
    python convert_to_pdf.py <input_docx_path> <output_pdf_path>
"""

import sys
import os
import json
import time
import subprocess


WD_FORMAT_PDF = 17  # wdFormatPDF


def _get_word_pids() -> set[int]:
    """Return the set of currently running WINWORD.EXE process IDs."""
    pids: set[int] = set()
    try:
        out = subprocess.check_output(
            ["tasklist", "/FI", "IMAGENAME eq WINWORD.EXE", "/FO", "CSV", "/NH"],
            stderr=subprocess.DEVNULL,
            timeout=10,
            text=True,
        )
        for line in out.splitlines():
            parts = [p.strip('"') for p in line.split('","')]
            if len(parts) >= 2 and parts[0].upper() == "WINWORD.EXE" and parts[1].isdigit():
                pids.add(int(parts[1]))
    except Exception:
        pass
    return pids


def _kill_spawned_word(pre_existing_pids: set[int], target_pid: int | None = None) -> None:
    """Terminate ONLY the exact WINWORD.EXE PID spawned by our COM automation.
    Never kills unrelated Word instances opened by the user while Drafto exports."""
    if target_pid is None or target_pid in pre_existing_pids:
        return
    # Only force-kill if our exact spawned PID is still alive after Quit()
    if target_pid not in _get_word_pids():
        return
    try:
        subprocess.run(
            ["taskkill", "/F", "/PID", str(target_pid)],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=10,
        )
    except Exception:
        pass


def _convert_with_word(docx_path: str, pdf_path: str, pre_existing_pids: set[int]) -> None:
    """Convert via Word COM automation, hardened against startup dialogs."""
    import win32com.client
    import pythoncom
    from win32com.client import constants  # noqa: F401

    pythoncom.CoInitialize()
    word = None
    doc = None
    spawned_pid = None
    try:
        word = win32com.client.DispatchEx("Word.Application")
        try:
            import win32process
            if hasattr(word, "Hwnd") and word.Hwnd:
                _, spawned_pid = win32process.GetWindowThreadProcessId(word.Hwnd)
        except Exception:
            pass
        # Run invisibly and suppress every modal dialog that would otherwise
        # block the automation thread (the real cause of Open.SaveAs hangs).
        try:
            word.Visible = False
        except Exception:
            pass
        try:
            word.DisplayAlerts = 0  # wdAlertsNone
        except Exception:
            pass
        try:
            # msoAutomationSecurityForceDisable = 3 — never run macros/prompts.
            word.AutomationSecurity = 3
        except Exception:
            pass

        # Open read-only, without recovery/repair prompts.
        doc = word.Documents.Open(
            os.path.abspath(docx_path),
            ConfirmConversions=False,
            ReadOnly=True,
            AddToRecentFiles=False,
        )
        doc.SaveAs(os.path.abspath(pdf_path), FileFormat=WD_FORMAT_PDF)
    finally:
        try:
            if doc is not None:
                doc.Close(False)
        except Exception:
            pass
        try:
            if word is not None:
                word.Quit()
        except Exception:
            _kill_spawned_word(pre_existing_pids, spawned_pid)
        try:
            pythoncom.CoUninitialize()
        except Exception:
            pass


def _convert_with_docx2pdf(docx_path: str, pdf_path: str) -> None:
    from docx2pdf import convert
    convert(docx_path, pdf_path)


def convert_docx_to_pdf(docx_path: str, pdf_path: str) -> None:
    if not os.path.exists(docx_path):
        raise FileNotFoundError(f"Input DOCX file not found: {docx_path}")

    output_dir = os.path.dirname(pdf_path)
    if output_dir and not os.path.exists(output_dir):
        os.makedirs(output_dir, exist_ok=True)

    is_windows = sys.platform.startswith("win")

    last_error = None
    if is_windows:
        # Try Word via COM, retrying once after clearing stray spawned instances.
        try:
            import win32com.client  # noqa: F401
            have_win32 = True
        except ImportError:
            have_win32 = False

        if have_win32:
            pre_existing_pids = _get_word_pids()
            for attempt in range(2):
                try:
                    _convert_with_word(docx_path, pdf_path, pre_existing_pids)
                    if os.path.exists(pdf_path):
                        print("SUCCESS")
                        return
                    last_error = "Word reported success but no PDF was written."
                except Exception as e:  # noqa: BLE001
                    last_error = str(e)
                # Clear only the Word instance(s) spawned by us and try one more time.
                _kill_spawned_word(pre_existing_pids)
                time.sleep(1.5)

        # Fall back to docx2pdf (also Word-backed, but a different code path).
        try:
            _convert_with_docx2pdf(docx_path, pdf_path)
            if os.path.exists(pdf_path):
                print("SUCCESS")
                return
            last_error = last_error or "docx2pdf produced no output file."
        except ImportError:
            pass
        except Exception as e:  # noqa: BLE001
            last_error = str(e)

        raise Exception(
            "Microsoft Word could not be automated to create the PDF "
            f"({last_error or 'unknown error'}). Make sure Word is installed and "
            "not showing a startup dialog. Drafto will now try LibreOffice instead."
        )

    # Non-Windows (Linux): docx2pdf only.
    try:
        _convert_with_docx2pdf(docx_path, pdf_path)
    except ImportError:
        raise ImportError(
            "docx2pdf library is not installed. Install it with: pip install docx2pdf"
        )
    except Exception as e:  # noqa: BLE001
        raise Exception(f"Conversion failed: {str(e)}")

    if not os.path.exists(pdf_path):
        raise Exception("PDF conversion appeared to succeed but output file was not created")
    print("SUCCESS")


def _launch_word():
    """Launch a hidden, modal-suppressed Word.Application COM instance and capture its exact PID."""
    import win32com.client

    pids_before = _get_word_pids()
    word = win32com.client.DispatchEx("Word.Application")
    spawned_pid = None
    try:
        import win32process
        if hasattr(word, "Hwnd") and word.Hwnd:
            _, spawned_pid = win32process.GetWindowThreadProcessId(word.Hwnd)
    except Exception:
        pass
    if not spawned_pid:
        new_pids = _get_word_pids() - pids_before
        if len(new_pids) == 1:
            spawned_pid = next(iter(new_pids))
    try:
        word.Visible = False
    except Exception:
        pass
    try:
        word.DisplayAlerts = 0  # wdAlertsNone
    except Exception:
        pass
    try:
        # msoAutomationSecurityForceDisable = 3 — never run macros/prompts.
        word.AutomationSecurity = 3
    except Exception:
        pass
    try:
        word.ScreenUpdating = False
    except Exception:
        pass
    return word, spawned_pid


def _close_word(word, pre_existing_pids: set[int], spawned_pid: int | None) -> None:
    try:
        if word is not None:
            word.Quit(0)  # wdDoNotSaveChanges
            # Give Word a brief moment to exit cleanly before checking if taskkill is needed
            time.sleep(0.4)
    except Exception:
        try:
            if word is not None:
                word.Quit()
                time.sleep(0.4)
        except Exception:
            _kill_spawned_word(pre_existing_pids, spawned_pid)


def _convert_batch_with_word(items: list[dict], pre_existing_pids: set[int]) -> dict[str, str]:
    """
    Convert multiple DOCX files to PDF in ONE Word.Application COM session.
    Streams `ITEM_OK:<id>` or `ITEM_ERR:<id>:<reason>` to stdout after each file
    so the Electron UI can report real-time per-document progress.
    Returns a dict of {id: error_message} for any items that failed.
    """
    import pythoncom

    pythoncom.CoInitialize()
    word = None
    spawned_pid = None
    errors: dict[str, str] = {}

    def _ensure_word():
        nonlocal word, spawned_pid
        if word is None:
            word, spawned_pid = _launch_word()

    def _reset_word():
        nonlocal word, spawned_pid
        old_pid = spawned_pid
        _close_word(word, pre_existing_pids, old_pid)
        word = None
        spawned_pid = None
        _kill_spawned_word(pre_existing_pids, old_pid)
        time.sleep(0.8)

    try:
        _ensure_word()
        for item in items:
            item_id = str(item.get("id", ""))
            docx_path = item["docx"]
            pdf_path = item["pdf"]

            if not os.path.exists(docx_path):
                err = f"Input DOCX file not found: {docx_path}"
                errors[item_id] = err
                print(f"ITEM_ERR:{item_id}:{err}", flush=True)
                continue

            out_dir = os.path.dirname(pdf_path)
            if out_dir and not os.path.exists(out_dir):
                os.makedirs(out_dir, exist_ok=True)

            ok = False
            last_err = None
            for attempt in range(2):
                doc = None
                try:
                    _ensure_word()
                    doc = word.Documents.Open(
                        os.path.abspath(docx_path),
                        ConfirmConversions=False,
                        ReadOnly=True,
                        AddToRecentFiles=False,
                    )
                    doc.SaveAs(os.path.abspath(pdf_path), FileFormat=WD_FORMAT_PDF)
                    try:
                        doc.Close(False)
                    except Exception:
                        pass
                    doc = None
                    if os.path.exists(pdf_path) and os.path.getsize(pdf_path) > 0:
                        ok = True
                        break
                    last_err = "Word reported success but no PDF was written."
                except Exception as e:  # noqa: BLE001
                    last_err = str(e)
                    try:
                        if doc is not None:
                            doc.Close(False)
                    except Exception:
                        pass
                    _reset_word()

            if ok:
                print(f"ITEM_OK:{item_id}", flush=True)
            else:
                errors[item_id] = last_err or "Unknown Word conversion error."
                clean_err = (errors[item_id] or "").replace("\r", " ").replace("\n", " ")
                print(f"ITEM_ERR:{item_id}:{clean_err}", flush=True)
    finally:
        _close_word(word, pre_existing_pids, spawned_pid)
        _kill_spawned_word(pre_existing_pids, spawned_pid)
        try:
            pythoncom.CoUninitialize()
        except Exception:
            pass

    return errors


def convert_batch(manifest_path: str) -> None:
    with open(manifest_path, "r", encoding="utf-8") as f:
        items = json.load(f)
    if not isinstance(items, list) or len(items) == 0:
        print("BATCH_DONE", flush=True)
        return

    is_windows = sys.platform.startswith("win")
    if is_windows:
        try:
            import win32com.client  # noqa: F401
            have_win32 = True
        except ImportError:
            have_win32 = False

        if have_win32:
            pre_existing_pids = _get_word_pids()
            errors = _convert_batch_with_word(items, pre_existing_pids)
            print("BATCH_DONE", flush=True)
            if errors:
                sys.exit(2)  # partial failure; caller can fallback for missing items
            return

    # Non-Windows or pywin32 unavailable: convert item-by-item via docx2pdf
    had_error = False
    for item in items:
        item_id = str(item.get("id", ""))
        try:
            _convert_with_docx2pdf(item["docx"], item["pdf"])
            if os.path.exists(item["pdf"]) and os.path.getsize(item["pdf"]) > 0:
                print(f"ITEM_OK:{item_id}", flush=True)
            else:
                had_error = True
                print(f"ITEM_ERR:{item_id}:No PDF written", flush=True)
        except Exception as e:  # noqa: BLE001
            had_error = True
            clean_err = str(e).replace("\r", " ").replace("\n", " ")
            print(f"ITEM_ERR:{item_id}:{clean_err}", flush=True)
    print("BATCH_DONE", flush=True)
    if had_error:
        sys.exit(2)


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--batch":
        try:
            convert_batch(sys.argv[2])
            sys.exit(0)
        except Exception as e:  # noqa: BLE001
            print(f"ERROR: {str(e)}", file=sys.stderr)
            sys.exit(1)

    if len(sys.argv) != 3:
        print("ERROR: Invalid arguments", file=sys.stderr)
        print("Usage: python convert_to_pdf.py <input_docx_path> <output_pdf_path>", file=sys.stderr)
        print("   or: python convert_to_pdf.py --batch <manifest.json>", file=sys.stderr)
        sys.exit(1)

    docx_path = sys.argv[1]
    pdf_path = sys.argv[2]

    try:
        convert_docx_to_pdf(docx_path, pdf_path)
        sys.exit(0)
    except Exception as e:  # noqa: BLE001
        print(f"ERROR: {str(e)}", file=sys.stderr)
        sys.exit(1)

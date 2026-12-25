import { draftoProjectSchema, type DraftoProject } from "@/lib/schema";
import { getSettings } from "@/components/dialogs/settings-dialog";
import { getWpFiledBy } from "@/lib/wp/wp-settings";
import { getOaFiledBy } from "@/lib/oa/oa-settings";
import { isScWpFamily, isAppeal } from "@/lib/court-family";

// A fresh blank project with the user's Settings → User Defaults pre-applied
// (currently AoR name/code). Used for the launch project and for "New Project".
// `courtType` selects the document type (SLP vs Delhi HC writ petition); it
// defaults to "SLP" so existing call sites and saved projects are unaffected.
export function newBlankProject(courtType: DraftoProject["courtType"] = "SLP"): DraftoProject {
  const project = draftoProjectSchema.parse({});
  project.courtType = courtType;
  try {
    const s = getSettings();
    if (s.defaultAorName) project.advocate.aorName = s.defaultAorName;
    if (s.defaultAorCode) project.advocate.aorCode = s.defaultAorCode;
    // Supreme Court Writ Petitions pre-seed Article 32 and checklist defaults.
    if (isScWpFamily(courtType)) {
      project.listingProforma.legalProvisions = [
        { id: `lp_${Date.now()}`, type: "Central Act", act: "Constitution of India, 1950", section: "Article 32" } as any
      ];
      project.checklist.q1_form28 = "NA";
      project.checklist.q3_papersArranged = "NA";
      project.standardIas.exemptionCertifiedCopy.active = false;
      project.standardIas.exemptionFromSurrendering.active = false;
      project.splitSynopsisAndLod = false;
    }
    // A statutory appeal is not in Form 28 and is not arranged under Order XXI,
    // so checklist points 1 and 3 start as "NA" — the same two the writ
    // petition answers that way, for the same reason.
    if (isAppeal(courtType)) {
      project.checklist.q1_form28 = "NA";
      project.checklist.q3_papersArranged = "NA";
      project.appeal.prayers = [
        {
          id: `item_${Date.now()}_1`,
          particulars: "Allow the present Appeal and set aside the Impugned Order; and",
          isHeading: false,
          heading: "",
        },
        {
          id: `item_${Date.now()}_2`,
          particulars: "Pass any such other or further order(s) as this Hon'ble Court may deem fit in the facts and circumstances of this case.",
          isHeading: false,
          heading: "",
        },
      ];
    }
    // Pre-fill advocate details from court settings defaults
    project.wp.advocate = { ...project.wp.advocate, ...getWpFiledBy() };
    project.oa.advocate = { ...project.oa.advocate, ...getOaFiledBy() };
    // Pre-fill default Facts mode from settings
    if (s.wpFactsFromLod !== undefined) {
      project.wp.annexureMode = s.wpFactsFromLod ? "lod" : "facts";
    }
    if (s.oaFactsFromLod !== undefined) {
      project.oa.annexureMode = s.oaFactsFromLod ? "lod" : "facts";
    }
  } catch {
    /* settings unavailable (e.g. SSR) — return the plain blank project */
  }
  return project;
}

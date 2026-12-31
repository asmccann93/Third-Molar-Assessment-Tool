import React, { useState, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";

/* ---------- inline icon shims (stand-ins for lucide-react, no external icon package) ---------- */
function Icon({ size = 16, color = "currentColor", style, children, viewBox = "0 0 24 24" }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox={viewBox}
      fill="none"
      stroke={color}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ display: "inline-block", verticalAlign: "middle", flexShrink: 0, ...style }}
    >
      {children}
    </svg>
  );
}

function ArrowLeft(props) {
  return (
    <Icon {...props}>
      <line x1="19" y1="12" x2="5" y2="12" />
      <polyline points="12 19 5 12 12 5" />
    </Icon>
  );
}

function ArrowRight(props) {
  return (
    <Icon {...props}>
      <line x1="5" y1="12" x2="19" y2="12" />
      <polyline points="12 5 19 12 12 19" />
    </Icon>
  );
}

function AlertTriangle(props) {
  return (
    <Icon {...props}>
      <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
      <line x1="12" y1="9" x2="12" y2="13" />
      <line x1="12" y1="17" x2="12.01" y2="17" />
    </Icon>
  );
}

function CheckCircle2(props) {
  return (
    <Icon {...props}>
      <circle cx="12" cy="12" r="10" />
      <path d="m9 12 2 2 4-4" />
    </Icon>
  );
}

function RotateCcw(props) {
  return (
    <Icon {...props}>
      <path d="M3 12a9 9 0 1 0 2.64-6.36L3 8" />
      <polyline points="3 3 3 8 8 8" />
    </Icon>
  );
}

function Circle(props) {
  return (
    <Icon {...props}>
      <circle cx="12" cy="12" r="10" />
    </Icon>
  );
}

function CheckSquare(props) {
  return (
    <Icon {...props}>
      <polyline points="9 11 12 14 22 4" />
      <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
    </Icon>
  );
}

function Square(props) {
  return (
    <Icon {...props}>
      <rect x="3" y="3" width="18" height="18" rx="2" />
    </Icon>
  );
}

function Download(props) {
  return (
    <Icon {...props}>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" y1="15" x2="12" y2="3" />
    </Icon>
  );
}

function Printer(props) {
  return (
    <Icon {...props}>
      <polyline points="6 9 6 2 18 2 18 9" />
      <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
      <rect x="6" y="14" width="12" height="8" />
    </Icon>
  );
}

function Upload(props) {
  return (
    <Icon {...props}>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="17 8 12 3 7 8" />
      <line x1="12" y1="3" x2="12" y2="15" />
    </Icon>
  );
}


/* ---------- design tokens ---------- */
const ink = "#101E3D";
const inkSoft = "#51607A";
const bg = "#F7F9FC";
const surface = "#FFFFFF";
const border = "#D6DCE8";
const teal = "#1E4D9B";
const tealDeep = "#0F2F63";
/* Red means stop, or refer. Amber means take care. Blue is information. Until
   30 December 2026 the amber was a lighter red (#D64545), so an easy tooth in a
   healthy 30-year-old was given a red warning for their age. */
const clay = "#A11D2E";
const amber = "#8A5200";
const FINDING = {
  clay: { edge: clay, line: "#EFCBD1", fill: "#FDF2F2" },
  amber: { edge: "#B26A00", line: "#EBD3A8", fill: "#FDF6EA" },
  teal: { edge: teal, line: "#C9D9F0", fill: surface },
};
const FINDING_ORDER = { clay: 0, amber: 1, teal: 2 };

const serif =
  '"Source Serif 4", "Iowan Old Style", Georgia, ui-serif, serif';
const sans =
  '"IBM Plex Sans", ui-sans-serif, -apple-system, "Segoe UI", sans-serif';
const mono = '"IBM Plex Mono", ui-monospace, "SFMono-Regular", monospace';

/* The drawings are files, not text inside the page (24 December 2026). Embedded,
   they made up over half of the page: every visit had to download and read all
   23 before the first question could appear. The page now asks for the ones the
   chosen arch needs as soon as a tooth is picked, several steps before the first
   drawing, and sw.js keeps all of them for offline use. img/ holds the original
   PNG artwork and the .webp made from it by src/pictures.mjs. */
const HOME = "/third-molar/";
const pic = (name) => `${HOME}img/${name}.webp`;

const TOOTH_CONICAL = pic("tooth-conical");
const TOOTH_STRAIGHT = pic("tooth-straight");
const TOOTH_CURVED = pic("tooth-curved");
const POSITION_A = pic("position-a");
const POSITION_B = pic("position-b");
const POSITION_C = pic("position-c");
const ANGULATION_VERTICAL = pic("angulation-vertical");
const ANGULATION_MESIOANGULAR = pic("angulation-mesioangular");
const ANGULATION_DISTOANGULAR = pic("angulation-distoangular");
const ANGULATION_HORIZONTAL = pic("angulation-horizontal");
const SPACE_CLASS_I = pic("space-class-i");
const SPACE_CLASS_II = pic("space-class-ii");
const SPACE_CLASS_III = pic("space-class-iii");

/* ---------- clinical content ---------- */
const MEDICAL_ITEMS = [
  { id: "chemoRadio", label: "Chemotherapy now, or radiotherapy to the head and neck at any time" },
  { id: "haemophilia", label: "Haemophilia or von Willebrand disease" },
  { id: "adrenal", label: "Adrenal insufficiency or long-term corticosteroid therapy" },
  /* The drugs linked to MRONJ, in SDCEP's risk groups since 25 December 2026. One item
     used to hold both a long course of tablets and any infusion for osteoporosis, and
     called all of it a raised risk; SDCEP puts an infusion given for under five years
     in its low-risk group. Each label says whether the drug is for cancer, because
     that decides the group before the length does, and the one that is says so in its
     first word: it comes first, and could be ticked for osteoporosis at a glance. */
  { id: "cancerBisphosphonates", label: "Cancer treatment with bisphosphonates (now or in the past), denosumab (Xgeva) or an anti-angiogenic drug such as bevacizumab" },
  { id: "bisphosphonates5plus", label: "Bisphosphonates for five years or more in total (oral or IV, now or in the past) \u2013 not for cancer" },
  { id: "bisphosphonatesUnder5", label: "Bisphosphonates for less than five years in total (oral or IV, now or in the past) \u2013 not for cancer" },
  /* Added 24 December 2026: until then a patient on Prolia could not be recorded,
     and the summary said nothing about MRONJ. */
  { id: "denosumab", label: "Denosumab for osteoporosis (Prolia)" },
  { id: "diabetes", label: "Type 1 or type 2 diabetes" },
  /* Split by drug class on 29 November 2026. SDCEP's advice for a higher
     bleeding risk procedure differs fundamentally between them - miss a dose,
     delay a dose, check an INR, or consult the prescriber - and a single
     "anticoagulant or antiplatelet therapy" tick could not carry any of it. */
  { id: "warfarin", label: "Warfarin or another vitamin K antagonist" },
  { id: "doac", label: "A direct oral anticoagulant (apixaban, rivaroxaban, edoxaban or dabigatran)" },
  { id: "lmwh", label: "Low molecular weight heparin injections (dalteparin, enoxaparin or tinzaparin)" },
  { id: "aspirin", label: "Aspirin" },
  { id: "antiplatelet", label: "Clopidogrel, prasugrel, ticagrelor or dipyridamole, with or without aspirin" },
  /* Split by risk level on the same date. NICE now directs dental teams to
     SDCEP for the high-risk group, where prophylaxis IS recommended; the
     previous single "high risk of endocarditis" item gave the moderate-risk
     advice to everyone. */
  { id: "ieHigh", label: "High risk of infective endocarditis \u2013 previous IE, a replaced heart valve (including one fitted through a vessel), a valve repaired with implanted material or through a vessel, untreated or palliated cyanotic congenital heart disease, a ventricular assist device, a heart transplant, or a heart defect repaired or a vascular graft fitted in the last 6 months" },
  { id: "ieModerate", label: "Moderate risk of infective endocarditis \u2013 rheumatic or degenerative valve disease, bicuspid aortic valve, an implanted cardiac device, or hypertrophic cardiomyopathy" },
];

/* Items no longer offered, kept so that an assessment saved by an earlier
   version still shows what was recorded. Without this, keepKnownIds would
   silently drop a recorded anticoagulant from a restored assessment. They are
   validated and labelled, never offered. */
const RETIRED_MEDICAL_ITEMS = [
  { id: "anticoag", label: "Anticoagulant or antiplatelet therapy (recorded by an earlier version)" },
  { id: "ie", label: "High risk of endocarditis (recorded by an earlier version)" },
  { id: "bisphosphonates", label: "Oral bisphosphonates for longer than five years, or IV for osteoporosis (recorded by an earlier version)" },
];
const MEDICAL_ITEMS_ALL = [...MEDICAL_ITEMS, ...RETIRED_MEDICAL_ITEMS];

/* What ticking an item clears. Recording something again under its new name clears the
   old one, which is what the old one's advice asks for: until 25 December 2026 that
   note stayed on the summary for good, because an item no longer offered cannot be
   unticked. The two lengths of bisphosphonate treatment clear each other, as only one
   can be true. */
const CLEARS = {
  cancerBisphosphonates: ["bisphosphonates"],
  bisphosphonates5plus: ["bisphosphonates", "bisphosphonatesUnder5"],
  bisphosphonatesUnder5: ["bisphosphonates", "bisphosphonates5plus"],
  warfarin: ["anticoag"], doac: ["anticoag"], lmwh: ["anticoag"], aspirin: ["anticoag"], antiplatelet: ["anticoag"],
  ieHigh: ["ie"], ieModerate: ["ie"],
};

/* The antithrombotic items, for the advice that applies to all of them. */
const ANTICOAGULANT_IDS = ["warfarin", "doac", "lmwh"];
const ANTIPLATELET_IDS = ["aspirin", "antiplatelet"];
const ANTITHROMBOTIC_IDS = [...ANTICOAGULANT_IDS, ...ANTIPLATELET_IDS, "anticoag"];

/* An anticoagulant and an antiplatelet together: neither drug's own advice holds,
   and this takes the place of both. */
const COMBINED_ANTITHROMBOTICS = {
  level: "amber",
  text: "An anticoagulant and an antiplatelet drug together \u2013 the bleeding risk is higher, and depends on the combination and the reason for it. Consult the prescribing clinician before planning the extraction, and do not stop either drug without written advice from the patient's cardiologist. Some patients take a combination for only three to four weeks, so it may be possible to delay the extraction until it ends.",
};

/* The drugs linked to MRONJ, as the advice names them. */
const MRONJ_DRUGS = [
  { id: "bisphosphonates5plus", name: "bisphosphonates for five years or more" },
  { id: "bisphosphonatesUnder5", name: "bisphosphonates for less than five years" },
  { id: "denosumab", name: "denosumab for osteoporosis" },
];
const MRONJ_IDS = ["cancerBisphosphonates", ...MRONJ_DRUGS.map((d) => d.id)];

/* One finding for all of them, because a patient has one risk group. A long course of
   tablets followed by denosumab is higher risk, and a finding for each drug would have
   said "higher" and "low" on the same summary. */
const mronjFinding = (meds) => {
  const technique = "an atraumatic technique, minimise bone removal, and include MRONJ in the consent discussion.";
  const cautious = `Consider an alternative to extraction first. If extraction is still the best option, use ${technique}`;
  const healing = "Review healing, and refer if the socket has not healed at eight weeks and MRONJ is suspected.";
  if (meds.includes("cancerBisphosphonates")) {
    return {
      level: "amber",
      text: `Bisphosphonates, denosumab or an anti-angiogenic drug for cancer \u2013 a substantially higher risk of medication-related osteonecrosis of the jaw (MRONJ) than treatment for osteoporosis. Liaise with the oncology team, and consider consulting a Specialist Oral Surgeon or a Specialist in Special Care Dentistry about the assessment and treatment plan. ${cautious} ${healing}`,
    };
  }
  const steroids = meds.includes("adrenal");
  const higher = steroids || meds.includes("bisphosphonates5plus");
  const names = MRONJ_DRUGS.filter((d) => meds.includes(d.id)).map((d) => d.name).join(", and ");
  const timing = meds.includes("denosumab")
    ? " A non-urgent extraction of a tooth without symptoms can be timed for the month before the next denosumab injection, with that injection delayed until the socket has healed, in agreement with the patient's doctor."
    : "";
  return {
    level: "amber",
    text: `${names.charAt(0).toUpperCase()}${names.slice(1)}${steroids ? ", alongside long-term steroids" : ""} \u2013 ${
      higher ? "a higher risk" : "a low risk"
    } of medication-related osteonecrosis of the jaw (MRONJ)${higher ? "" : ", unless the patient has had it before"}. The MRONJ risk alone is not a reason to refer. Do not advise stopping the medication. ${
      higher ? cautious : `Use ${technique}`
    }${timing} ${healing}`,
  };
};

/* Concise chairside considerations shown in the summary for each medical factor.
   Format: risk, then the action to take. Edit the wording here, or in mronjFinding
   above for the drugs linked to MRONJ. */
const MEDICAL_CONSIDERATIONS = {
  chemoRadio: {
    level: "clay",
    text: "Chemotherapy or head and neck radiotherapy \u2013 risk of osteoradionecrosis, impaired healing and post-operative infection. Liaise with the oncology team about timing before proceeding.",
  },
  haemophilia: {
    level: "clay",
    text: "Haemophilia or von Willebrand disease \u2013 significant bleeding risk. Arrange haematology input on factor replacement or desmopressin cover before the extraction date.",
    setting: "A hospital setting is preferred.",
  },
  adrenal: {
    level: "clay",
    text: "Adrenal insufficiency or long-term corticosteroids \u2013 surgery is a physiological stressor and can precipitate an adrenal crisis. Confirm with the patient's medical team whether steroid cover is needed, and be prepared to recognise and manage a crisis.",
  },
  bisphosphonates: {
    level: "amber",
    text: "Bisphosphonates were recorded by an earlier version of this tool, which did not ask how long an infusion had been given. The risk of medication-related osteonecrosis of the jaw depends on it, so re-record them on the medical history step to get the right advice.",
  },
  diabetes: {
    level: "amber",
    text: "Diabetes \u2013 impaired healing and increased infection risk, particularly if poorly controlled. Check recent glycaemic control, book an early appointment, and confirm the patient can eat normally afterwards.",
  },
  warfarin: {
    level: "amber",
    text: "Warfarin or another vitamin K antagonist \u2013 a surgical third molar removal is a higher bleeding risk procedure. Check the INR, ideally within 24 hours of treatment, or within 72 hours if the patient is stably anticoagulated. Below 4, treat without interrupting the medication: limit the initial treatment area, stage extensive work, and use sutures and packing. At 4 or above, delay invasive treatment, and refer if it is urgent.",
  },
  doac: {
    level: "amber",
    text: "A direct oral anticoagulant \u2013 a simple extraction carries a low risk of bleeding complications, so treat without interrupting the medication. A surgical removal is a higher bleeding risk procedure, for which the dose is adjusted rather than the drug stopped. Advise the patient to miss the morning dose of apixaban or dabigatran, or to delay a morning dose of rivaroxaban or edoxaban. The next dose, whether delayed or the usual evening one, is taken no earlier than four hours after haemostasis. Treat early in the day, limit the initial treatment area, stage extensive work, and use sutures and packing. Consult the prescribing clinician only if required.",
  },
  lmwh: {
    level: "amber",
    text: "Low molecular weight heparin \u2013 the bleeding risk depends on the dose. On a prophylactic dose, treat without interrupting the medication: limit the initial treatment area, stage extensive work, and use sutures and packing. On a treatment dose, consult the prescribing clinician before planning the extraction.",
  },
  aspirin: {
    level: "amber",
    text: "Aspirin \u2013 bleeding may be prolonged. Treat without interrupting the medication: limit the initial treatment area, consider staging extensive work, and use local haemostatic measures.",
  },
  antiplatelet: {
    level: "amber",
    text: "Clopidogrel, prasugrel, ticagrelor or dipyridamole, with or without aspirin \u2013 bleeding may be prolonged, possibly for up to an hour. Treat without interrupting the medication, because stopping it raises the risk of a serious thromboembolic event. Allow time to achieve haemostasis, limit the initial treatment area, consider staging extensive work, and use sutures and packing.",
  },
  anticoag: {
    level: "amber",
    text: "Anticoagulant or antiplatelet therapy was recorded by an earlier version of this tool, which did not ask which drug. The advice now differs by drug class, so re-record it on the medical history step to get it.",
  },
  ieHigh: {
    level: "amber",
    text: "High risk of infective endocarditis \u2013 an extraction is an at-risk procedure and antibiotic prophylaxis should be offered to this group. Give amoxicillin 2 g or 3 g by mouth 30 to 60 minutes beforehand, or clarithromycin or azithromycin 500 mg where the patient is allergic to penicillin. Discuss the benefits and the harms, including hypersensitivity and anaphylaxis, so the patient can decide. Check the BNF for interactions, and give advice on oral health, the symptoms of endocarditis and when to seek help. The Endocarditis tool on this site has the full list of who is at risk, the drug interactions and what to tell the patient.",
  },
  ieModerate: {
    level: "amber",
    text: "Moderate risk of infective endocarditis \u2013 antibiotic prophylaxis is not recommended for this group, and is needed only where the patient's cardiac team has specified it. Confirm with that team if there is any doubt, and give advice on oral health, the symptoms of endocarditis and when to seek help.",
  },
  ie: {
    level: "amber",
    text: "An endocarditis risk was recorded by an earlier version of this tool, which did not distinguish high risk from moderate risk. Prophylaxis is now recommended for the high-risk group and not for the moderate-risk group, so re-record it on the medical history step to get the right advice.",
  },
};

/* All seven Rood and Shehab signs are recorded, but only three of them are
   named by RCS England as the plain-film signs associated with nerve injury:
   darkening of the root, interruption of the canal's white lines, and diversion
   of the canal. Until 29 November 2026 the tool counted all seven equally, so
   two of the four RCS does not endorse could raise the highest-level warning
   and prompt a coronectomy. Escalation now keys off the endorsed three; the
   other four are still recorded and still reported. */
const IAN_SIGNS = [
  { id: "darkRoot", label: "Darkening of the root", rcs: true },
  { id: "deflection", label: "Deflection of the root" },
  { id: "rootNarrowing", label: "Narrowing of the root" },
  { id: "tramline", label: 'Interruption of the radio-opaque canal lines ("tramlines")', rcs: true },
  { id: "diversion", label: "Diversion of the inferior alveolar canal", rcs: true },
  { id: "narrowing", label: "Narrowing of the inferior alveolar canal" },
  { id: "bifidApex", label: "Dark and bifid root apex" },
];
const RCS_IAN_IDS = IAN_SIGNS.filter((sign) => sign.rcs).map((sign) => sign.id);

/* Maxillary tuberosity fracture is the characteristic accident of upper third
   molar removal and it is not rare: 18.1% of 403 non-surgical upper third molar
   extractions in Shmuly 2022. The factors below are the ones that paper and the
   wider literature name but which the tool does not already ask about
   elsewhere. Age and root morphology are the other two reported risk factors
   and are asked on their own steps, so the finding reads them from there rather
   than asking twice. None of these carries points or sets a referral level:
   they predict a complication, not the difficulty of the extraction. */
/* Added 13 December 2026 (v1.7.0; rebuilt into the committed source 22 December
   2026, the original build never having reached the repository). RCS England's
   parameters of care list four tooth-related contraindications to coronectomy -
   a non-vital or carious third molar, a mobile tooth, apical disease, and an
   associated cyst or tumour. Until this question existed the coronectomy finding
   named all four and then admitted the tool asked about none of them, handing the
   check back to the clinician at precisely the moment it was offering the
   procedure.

   Clinical, not radiographic: caries, breakdown and mobility are visible without
   a film, so this is deliberately outside RADIOGRAPHIC_KEYS and is asked on the
   provisional path too. Apical disease and an associated lesion normally need a
   radiograph but belong to the same contraindication set, so they are listed
   here rather than split across two steps.

   No points and no referral floor. These bear on whether coronectomy is
   available and on whether the crown survives elevation. Neither is a measured
   contribution to surgical difficulty, and the three-factor score is not
   reopened without evidence that survives adjustment - the standard sinus
   proximity was held to in November.

   `coronectomy` marks the RCS contraindications; `fragile` marks the states that
   predict the crown failing under an elevator. An item can carry both. `label`
   is for the checkbox and the summary row; `noun` (RCS's own wording) and `adj`
   are for sentences, because a lower-cased label reads "recorded as carious or
   unrestorable crown". */
const CROWN_STATE = [
  { id: "cariousUnrestorable", label: "Carious or unrestorable crown", coronectomy: true, fragile: true,
    noun: "a carious or unrestorable crown", adj: "carious or unrestorable" },
  { id: "nonVital", label: "Non-vital or root-filled", coronectomy: true,
    noun: "a non-vital or root-filled tooth" },
  { id: "mobile", label: "Mobile", coronectomy: true,
    noun: "a mobile tooth" },
  { id: "apicalDisease", label: "Apical disease", coronectomy: true,
    noun: "apical disease" },
  { id: "associatedLesion", label: "Associated cyst or tumour", coronectomy: true,
    noun: "an associated cyst or tumour" },
  { id: "heavilyRestored", label: "Heavily restored or structurally weakened crown", fragile: true,
    adj: "heavily restored or structurally weakened" },
];

/* "a, b and c" - a label list reads as a sentence, not as a form field. */
const asList = (xs) =>
  xs.length < 2 ? xs.join("") : xs.slice(0, -1).join(", ") + " and " + xs[xs.length - 1];

const TUBEROSITY_RISKS = [
  { id: "overErupted", label: "Over-erupted or unopposed" },
  { id: "ankylosis", label: "Ankylosis or hypercementosis suspected" },
  { id: "periapical", label: "Chronic periapical infection" },
];

/* Why the tooth is being considered for extraction (30 December 2026). The step used
   to ask only whether there was a clear justification and record "Yes", so the summary
   could not say what it was, and a referral that leaves out the history comes back.
   The reasons cover the five categories in the RCS England parameters of care -
   therapeutic, medical, surgical, high risk of disease and access to care - and NICE
   TA1. `label` is what is ticked; `said` is how it reads in a sentence. */
const REASON_GROUPS = [
  { head: "Disease in or around the tooth", items: [
    { id: "pericoronitisOnce", label: "Pericoronitis: one severe episode", said: "one severe episode of pericoronitis" },
    { id: "pericoronitis", label: "Pericoronitis: repeated episodes", said: "repeated episodes of pericoronitis" },
    { id: "caries", label: "Caries in the third molar that cannot be restored", said: "unrestorable caries in the third molar" },
    { id: "secondMolar", label: "Caries in the second molar, or removal needed so that it can be restored", said: "caries in the second molar, or removal needed so that it can be restored" },
    { id: "periodontal", label: "Periodontal disease affecting the third molar, the second molar or both", said: "periodontal disease affecting the third molar, the second molar or both" },
    { id: "periapical", label: "Periapical abscess, irreversible pulpitis or spreading infection", said: "periapical abscess, irreversible pulpitis or spreading infection" },
    { id: "resorption", label: "Resorption of the third molar, the second molar or both", said: "resorption of the third molar, the second molar or both" },
    { id: "fractured", label: "Fractured third molar", said: "a fractured third molar" },
    { id: "pathology", label: "Cyst or tumour associated with the third molar", said: "a cyst or tumour associated with the third molar" },
  ] },
  { head: "Before other treatment", items: [
    { id: "medical", label: "Before treatment that would make a later extraction riskier: bisphosphonates, denosumab, an anti-angiogenic drug, chemotherapy, radiotherapy to the head and neck, or immunosuppressants", said: "to be done before medical treatment that would make a later extraction riskier" },
    { id: "surgical", label: "The tooth lies in the way of other surgery: a fractured jaw, orthognathic surgery, or removal of a cyst or tumour", said: "the tooth lies within a planned surgical field" },
  ] },
  { head: "Prevention and access to care", items: [
    { id: "highRisk", label: "High risk of disease: partially erupted, and angled mesially or horizontally by 30 to 90 degrees", said: "high risk of disease (partially erupted, and angled mesially or horizontally by 30 to 90 degrees)" },
    { id: "access", label: "Limited access to dental care, such as deployed service personnel or long periods overseas", said: "limited access to dental care" },
  ] },
  { head: "Anything else", items: [
    { id: "other", label: "Another clear reason", said: "another clear reason" },
  ] },
];
const REASONS = REASON_GROUPS.flatMap((g) => g.items);
/* What the summary says. A record saved before the question existed holds "Yes" alone. */
const reasonText = (ans) => {
  if (ans.justification !== "Yes") return ans.justification;
  const said = REASONS.filter((r) => ans.reasons.includes(r.id)).map((r) => r.said).join("; ");
  return said ? said.charAt(0).toUpperCase() + said.slice(1) : "Yes (the reason was not recorded)";
};

const STEPS = [
  { key: "tooth", label: "Tooth being assessed", tag: "" },
  { key: "justification", label: "Reason for extraction", tag: "" },
  { key: "radiograph", label: "Radiographic assessment available", tag: "" },
  { key: "ageGroup", label: "Age group", tag: "" },
  { key: "medicalHistory", label: "Relevant medical history", tag: "" },
  { key: "socialHistory", label: "Smoking and alcohol history", tag: "" },
  { key: "mouthOpening", label: "Mouth opening", tag: "" },
  { key: "crownState", label: "Condition of the crown", tag: "" },
  { key: "rootMorphology", label: "Root morphology", tag: "" },
  { key: "angulation", label: "Angulation of impaction", tag: "" },
  { key: "secondMolarRelation", label: "Relationship to the second molar", tag: "", arch: "upper" },
  { key: "buccalPalatal", label: "Buccal / palatal position", tag: "", arch: "upper" },
  { key: "sinusProximity", label: "Maxillary sinus proximity", tag: "", arch: "upper" },
  { key: "depth", label: "Depth of impaction", tag: "" },
  { key: "spaceAvailable", label: "Available space (ramus relationship)", tag: "", arch: "lower" },
  { key: "ianSigns", label: "Radiographic signs of IAN proximity", tag: "", arch: "lower" },
  { key: "tuberosityRisk", label: "Tuberosity fracture risk factors", tag: "", arch: "upper" },
];

/* Whether a step has everything it needs. The checklists can be left empty -
   nothing ticked means none present - so they always have. */
const isAnswered = (ans, key) => {
  switch (key) {
    case "socialHistory":
      return ans.smoker !== null && ans.alcohol !== null && (ans.alcohol !== "Yes" || ans.alcoholOver14 !== null);
    case "tuberosityRisk":
    case "crownState":
    case "ianSigns":
      return true;
    default:
      return ans[key] !== null;
  }
};
const CHECKLISTS = ["crownState", "ianSigns", "tuberosityRisk"];

/* A question with one answer moves on by itself (24 December 2026): half the
   taps in an assessment used to be Continue. These answers do not, because each
   one stops the assessment, changes what follows, or opens more to fill in, and
   that should take a second, deliberate tap. */
const WAIT_FOR_CONTINUE = { radiograph: "No", medicalHistory: "Yes" };
const HOLD_MS = 180;  // long enough to see which answer was taken
const GUARD_MS = 400; // a double tap must not answer the next question too

/* What does not change from one wisdom tooth to the next in the same patient. */
const PATIENT_STEPS = ["ageGroup", "medicalHistory", "socialHistory", "mouthOpening"];

/* Which arch a tooth belongs to. Drives step visibility, scoring and advisories. */
const archOfTooth = (tooth) =>
  tooth && (tooth.indexOf("18") === 0 || tooth.indexOf("28") === 0) ? "upper" : "lower";

/* What a radiograph is wanted for. An upper wisdom tooth lies by the sinus, not
   the inferior alveolar nerve; until 29 December 2026 every tooth was given the
   nerve. */
const radiographShows = (arch) =>
  arch === "upper"
    ? "the roots and their relationship to the maxillary sinus"
    : "the relationship of the tooth to the inferior alveolar nerve";

/* The four third molars, in chart order: the patient's right on the left, as on
   an OPT. */
const TEETH = ["18 (upper right)", "28 (upper left)", "48 (lower right)", "38 (lower left)"];

/* Upper-arch option strings, kept as constants so the question, the scoring
   table and the summary can never drift apart. */
/* ---------- scored option registry ----------
   Answers are stored as stable ids, never as the wording shown on screen. The
   labels here are the only place the wording lives, so it can be edited freely
   without touching the scoring tables, the findings, or previously saved
   assessments. LEGACY_LABEL_TO_ID migrates data recorded before this change. */
/* ---------- evidence base ----------
   Sources live here, apart from the advisory text, which stays free of inline
   citations by design. The reference screen renders from this data, so a claim
   and its source cannot drift apart. */
const REFERENCES = [
  { id: "rcsfds2020", group: "Guidance",
    short: "RCS England FDS 2020",
    text: "Renton T, Coulthard P, Chiu G, et al. Parameters of care for patients undergoing mandibular third molar surgery. Faculty of Dental Surgery, Royal College of Surgeons of England; 2020 (this version edited May 2021)." },
  { id: "niceta1", group: "Guidance",
    short: "NICE TA1",
    text: "National Institute for Health and Care Excellence. Guidance on the extraction of wisdom teeth. Technology appraisal guidance TA1. NICE; 27 March 2000, last reviewed 31 March 2015." },
  { id: "baos", group: "Guidance",
    short: "BAOS clinical guidelines",
    text: "British Association of Oral Surgeons. Clinical guidelines. Available at baos.org.uk." },
  { id: "sdcepanticoag", group: "Guidance",
    short: "SDCEP anticoagulants 2022",
    text: "Scottish Dental Clinical Effectiveness Programme. Management of dental patients taking anticoagulants or antiplatelet drugs. 2nd edition. SDCEP; March 2022." },
  { id: "sdcepmronj", group: "Guidance",
    short: "SDCEP MRONJ",
    text: "Scottish Dental Clinical Effectiveness Programme. Oral health management of patients at risk of medication-related osteonecrosis of the jaw. SDCEP; 2017, reviewed and extant with a guidance supplement March 2024." },
  { id: "rcsonc2025", group: "Guidance",
    short: "RCS England cancer therapy 2025",
    text: "Kumar N, Stockham L, Koshal S, et al. The oral and dental management of patients before, during and after cancer therapy. Faculty of Dental Surgery, Royal College of Surgeons of England; 2025 (this version February 2026)." },
  { id: "sdcepie", group: "Guidance",
    short: "SDCEP endocarditis 2026",
    text: "Scottish Dental Clinical Effectiveness Programme. Antibiotic prophylaxis against infective endocarditis: implementation advice for the dentally relevant recommendations of NICE CG64. 2nd edition. SDCEP; March 2026." },
  { id: "nicecg64", group: "Guidance",
    short: "NICE CG64",
    text: "National Institute for Health and Care Excellence. Prophylaxis against infective endocarditis. Clinical guideline CG64. NICE; 2008, updated 2016." },

  { id: "bhansali2020", group: "Primary literature",
    short: "Bhansali 2020",
    text: "Bhansali SP, Bhansali S, Tiwari A. Review of difficulty indices for removal of impacted third molars and a new classification of difficulty indices. J Maxillofac Oral Surg. 2020;20(2):167-179." },
  { id: "bali2013", group: "Primary literature",
    short: "Bali 2013",
    text: "Bali A, Bali D, Sharma A, Verma G. Is Pederson index a true predictive difficulty index for impacted mandibular third molar surgery? A meta-analysis. J Maxillofac Oral Surg. 2013;12(3):359-364." },
  { id: "yuasa2002", group: "Primary literature",
    short: "Yuasa 2002",
    text: "Yuasa H, Kawai T, Sugiura M. Classification of surgical difficulty in extracting impacted third molars. Br J Oral Maxillofac Surg. 2002;40:26-31." },
  { id: "renton2001", group: "Primary literature",
    short: "Renton 2001",
    text: "Renton T, Smeeton N, McGurk M. Factors predictive of difficulty of mandibular third molar surgery. Br Dent J. 2001;190(11):607-610." },
  { id: "sanchez2024", group: "Primary literature",
    short: "Sanchez-Torres 2024",
    text: "Sanchez-Torres A, Panos-Crespo A, Sales-Collado M, et al. Predictors of surgical difficulty in upper third molar removal: a prospective cohort study. Med Oral Patol Oral Cir Bucal. 2024;29(3):e343-e349." },
  { id: "hafezi2019", group: "Primary literature",
    short: "Hafezi 2019",
    text: "Hafezi L, Sakhdari S, Moaiyedmohseni N. Morphology of the roots and canals of mandibular third molars, their symmetry and related factors using cone-beam computed tomography. Iran Endod J. 2019;14(4):283-288." },
  { id: "rood1990", group: "Primary literature",
    short: "Rood & Shehab 1990",
    text: "Rood JP, Shehab BAAN. The radiological prediction of inferior alveolar nerve injury during third molar surgery. Br J Oral Maxillofac Surg. 1990;28(1):20-25. doi:10.1016/0266-4356(90)90005-6" },
  { id: "dellhano2020", group: "Primary literature",
    short: "Del Lhano 2020",
    text: "Del Lhano NC, Ribeiro RA, Martins CC, Assis NMSP, Devito KL. Panoramic versus CBCT used to reduce inferior alveolar nerve paresthesia after third molar extractions: a systematic review and meta-analysis. Dentomaxillofac Radiol. 2020;49(4):20190265." },
  { id: "lee2023", group: "Primary literature",
    short: "Lee 2023",
    text: "Lee J, Feng B, Park JS, Foo M, Kruger E. Incidence of lingual nerve damage following surgical extraction of mandibular third molars with lingual flap retraction: a systematic review and meta-analysis. PLoS One. 2023;18(2):e0282185." },
  { id: "baus2024", group: "Primary literature",
    short: "Baus-Dominguez 2024",
    text: "Baus-Dominguez M, Lima-Sanchez B, Hermida-Cabrera P, et al. Estimating the extraction time of an upper third molar: proposal and validation of results. Diagnostics (Basel). 2024;14(18):2075." },
  { id: "noro2026", group: "Primary literature",
    short: "Noro 2026",
    text: "Noro A, Snall J, Venta I. The effect of age on third molar extraction difficulty: a retrospective cross-sectional cohort study. Acta Odontol Scand. 2026;85:33-39." },
  { id: "kusnierek2022", group: "Primary literature",
    short: "Kusnierek 2022",
    text: "Kusnierek W, Brzezinska K, Nijakowski K, Surdacka A. Smoking as a risk factor for dry socket: a systematic review. Dent J (Basel). 2022;10(7):121." },
  { id: "cervera2016", group: "Primary literature",
    short: "Cervera-Espert 2016",
    text: "Cervera-Espert J, Perez-Martinez S, Cervera-Ballester J, Penarrocha-Oltra D, Penarrocha-Diago M. Coronectomy of impacted mandibular third molars: a meta-analysis and systematic review of the literature. Med Oral Patol Oral Cir Bucal. 2016;21(4):e505-e513." },
  { id: "metwaly2026", group: "Primary literature",
    short: "Metwaly 2026",
    text: "Metwaly AS. Coronectomy versus total extraction for third molar surgery: a systematic review and meta-analysis. Cureus. 2026;18(3):e105646." },
  { id: "shmuly2022", group: "Primary literature",
    short: "Shmuly 2022",
    text: "Shmuly T, Winocur-Arias O, Kahn A, Findler M, Adam I. Maxillary tuberosity fractures following third molar extraction, prevalence, and risk factors. J Craniofac Surg. 2022;33(7):e708-e712. doi:10.1097/SCS.0000000000008654" },
  { id: "crespo2024", group: "Primary literature",
    short: "Crespo Reinoso 2024",
    text: "Crespo Reinoso PA, Cardenas N, Caivinagua A. Accidental displacement of third molar: a systematic review. J Maxillofac Oral Surg. 2024;23(6):1449-1454. doi:10.1007/s12663-023-02038-8" },
];

/* What each figure or recommendation in this tool rests on. */
const EVIDENCE_MAP = [
  { topic: "Justification for extraction",
    claim: "The recognised indications for removal, and the halt when none is present. The reasons offered cover the five categories in the RCS England parameters of care: therapeutic, high risk of disease, medical, surgical and access. NICE TA1 is from 2000 and SIGN 43, the only Scottish guideline on third molars, is also from 2000 and has no replacement; the NHS Scotland dental library points to TA1 alongside it.",
    refs: ["niceta1", "rcsfds2020"] },
  { topic: "Surgical difficulty score",
    claim: "The three-factor structure of angulation, depth, and a third factor that differs by arch: the ramus relationship in the mandible, the relationship to the second molar in the maxilla. The published indices this follows were developed and validated on mandibular third molars only.",
    refs: ["bhansali2020", "bali2013", "yuasa2002", "renton2001", "sanchez2024"] },
  { topic: "Depth of impaction",
    claim: "Depth as an independent predictor of surgical difficulty.",
    refs: ["renton2001", "yuasa2002", "bhansali2020"] },
  { topic: "Patient age",
    claim: "An independent predictive effect above 35 years; demanding extractions around eight times more frequent at 50 to 59 than in the youngest group; age not a significant predictor of the difficulty of maxillary third molar removal, though it does predict tuberosity fracture, which rises by about 3% per year of age.",
    refs: ["renton2001", "noro2026", "sanchez2024", "shmuly2022"] },
  { topic: "Smoking",
    claim: "More than three times the odds of dry socket, at an incidence of approximately 13% against 4%.",
    refs: ["kusnierek2022"] },
  { topic: "Root morphology",
    claim: "Unfavourable root formation as an independent predictor, and root morphology symmetrical between sides in approximately 95% of patients.",
    refs: ["renton2001", "hafezi2019"] },
  { topic: "Inferior alveolar nerve proximity",
    claim: "The seven panoramic signs of a close relationship between the third molar and the mandibular canal, named in this tool as the Rood and Shehab criteria. All seven are recorded, but the risk level and the coronectomy prompt key off the three that the RCS England parameters of care name as the plain-film signs associated with nerve injury: darkening of the root, interruption of the canal's white lines, and diversion of the canal.",
    refs: ["rood1990", "rcsfds2020"] },
  { topic: "Imaging and CBCT",
    claim: "CBCT has not been shown to reduce the incidence of nerve injury compared with panoramic radiography. RCS England makes a strong recommendation (grade A) that CBCT should not be used routinely in the radiographic assessment of third molars, and an open recommendation (grade B2) that it may be useful where conventional imaging shows a close relationship with the inferior dental canal and the findings would change management.",
    refs: ["dellhano2020", "rcsfds2020"] },
  { topic: "Coronectomy",
    claim: "Approximately 89% reduction in neurosensory loss, reoperation for root retrieval in around 1% of cases, and roots migrating about 2 mm over two years before stabilising. The contraindications named in the advice are those listed in the RCS England parameters of care: immunocompromise, radiotherapy, neuromuscular disorders and diabetes among patient factors, and a non-vital or carious tooth, mobility, apical disease or an associated cyst or tumour among tooth factors. This tool records three of the patient factors and all of the tooth factors, and does not suggest a coronectomy where one of the tooth factors is recorded.",
    refs: ["cervera2016", "metwaly2026", "rcsfds2020"] },
  { topic: "Lingual nerve",
    claim: "Lingual retraction carries an approximately fivefold increase in temporary lingual nerve disturbance, with insufficient evidence that it reduces permanent injury.",
    refs: ["lee2023"] },
  { topic: "Maxillary third molars",
    claim: "Impaction against the second molar as the one anatomical factor that independently predicted a longer and harder extraction in the only prospective upper-arch cohort (operative time +2.76 minutes, p=.010; surgeon-rated difficulty +0.65, p=.003). In that cohort angulation, depth, available distal space and sinus proximity were each associated with difficulty on bivariate testing and none of them survived adjustment, which is why sinus proximity no longer carries points.",
    refs: ["sanchez2024"] },
  { topic: "Maxillary angulation order",
    claim: "Not taken from published evidence. The order used here - vertical easiest, then disto-angular, then mesio-angular, then horizontal - is clinical reasoning about where the bone to be removed lies, and it is not the mandibular order. The cited upper-arch cohort did not rank the angulation categories and found angulation did not survive multivariate adjustment. One retrospective series reports a lower tuberosity fracture rate for disto-angular upper third molars, which is consistent with this order but is not a difficulty measure.",
    refs: ["sanchez2024", "shmuly2022"] },
  { topic: "Maxillary score bands",
    claim: "The maxillary category and referral bands sit one point above the mandibular ones. The reasoning is that in the cited upper-arch cohort 86% of extractions were completed with forceps and elevators alone, at a mean operative time of 10.4 minutes and a mean surgeon-rated difficulty of 3.2 out of 10, so thresholds derived from mandibular third molars over-refer in the maxilla. Like the referral levels themselves, the bands are a local convention and not a validated threshold.",
    refs: ["sanchez2024"] },
  { topic: "Maxillary tuberosity fracture and displacement",
    claim: "Tuberosity fracture in 18.1% of 403 non-surgical upper third molar extractions, 25.0% above the age of 30 against 12.1% at or below it, 30.7% with divergent or markedly curved roots against 13.1% with convergent roots, and a lower rate for disto-angular teeth. The infratemporal fossa is the commonest site of accidental displacement of an upper third molar.",
    refs: ["shmuly2022", "crespo2024"] },
  { topic: "Estimating upper third molar operating time",
    claim: "Not used by this tool. The published regression model for upper third molar extraction time takes ostectomy, odontosection and suturing as inputs, which are known only after the operation, so it cannot inform a pre-operative assessment. It is listed because it is the other upper-arch paper a reader may expect to see.",
    refs: ["baus2024"] },
  { topic: "Medication-related osteonecrosis of the jaw",
    claim: "The risk groups are SDCEP's. Low risk: a bisphosphonate for less than five years, or denosumab, for osteoporosis or another non-malignant bone disease, without systemic steroids. Higher risk: a bisphosphonate for more than five years, systemic steroids alongside either drug, any of these drugs or an anti-angiogenic drug given for cancer, or previous MRONJ. Exactly five years falls between the two groups and is treated here as higher risk. A bisphosphonate counts however long ago it was taken. For both groups SDCEP advises straightforward extractions in primary care, once alternatives have been considered for those at higher risk, and finds no benefit in referring for the drug alone, so none of these drugs sets a minimum referral level here. Where the drug is for cancer, it advises considering a specialist's opinion on assessment and treatment planning, and the summary says so beside the suggested provider.",
    refs: ["sdcepmronj", "rcsonc2025"] },
  { topic: "Anticoagulants and antiplatelet drugs",
    claim: "A simple extraction is in SDCEP's low-risk group and a surgical removal in its higher-risk group. A direct oral anticoagulant is not interrupted for the first; for the second, miss the morning dose of apixaban or dabigatran or delay a morning dose of rivaroxaban or edoxaban, with the next dose no earlier than four hours after haemostasis. The dose is adjusted rather than the drug stopped, and the guidance does not require contacting the prescriber to do it. Treat on warfarin where the INR is below 4, and delay or refer at 4 or above. Treat through single or dual antiplatelet therapy (a strong recommendation) and through a prophylactic dose of low molecular weight heparin. Consult the prescriber about a treatment dose of heparin, or an anticoagulant taken with an antiplatelet.",
    refs: ["sdcepanticoag"] },
  { topic: "Infective endocarditis",
    claim: "Prophylaxis is not recommended routinely, and since its 2024 surveillance review NICE directs dental teams to SDCEP's implementation advice for patients at high risk. In that advice, which NICE endorses, prophylaxis IS recommended before extractions and oral surgery for the high-risk group - previous infective endocarditis, a prosthetic valve, untreated or palliated cyanotic congenital heart disease, or a ventricular assist device. It should be considered after a transcatheter mitral or tricuspid valve repair or a heart transplant, and for the first six months after some other devices and grafts, all of which SDCEP counts as high risk. It is not recommended for the moderate-risk group unless the cardiac team has specified it. Amoxicillin 2 g or 3 g, or clarithromycin or azithromycin 500 mg where penicillin is not an option, 30 to 60 minutes beforehand.",
    refs: ["sdcepie", "nicecg64"] },
  { topic: "Referral levels",
    claim: "The four referral levels, and the score bands that set them, are not derived from published evidence. They reflect UK service configuration and professional judgement, and should be read as a local convention rather than a validated threshold. Four factors set a minimum level independently of the score: roots projecting into the antrum, chemotherapy now or head and neck radiotherapy at any time, haemophilia or von Willebrand disease, and adrenal insufficiency or long-term corticosteroid therapy.",
    refs: ["rcsfds2020", "baos"] },
];

const OPTION_GROUPS = {
  rootMorphology: [
    { id: "conical", label: "Conical / Fused" },
    { id: "straight", label: "Straight" },
    { id: "curved", label: "Curved / Dilacerated" },
  ],
  angulation: [
    { id: "vertical", label: "Vertical" },
    { id: "mesioangular", label: "Mesio-angular" },
    { id: "distoangular", label: "Disto-angular" },
    { id: "horizontal", label: "Horizontal" },
  ],
  depth: [
    { id: "depthA", label: "Level with or above the occlusal surface of the adjacent second molar" },
    { id: "depthB", label: "Below the occlusal plane of the adjacent second molar but above its cervical line" },
    { id: "depthC", label: "Below the cervical line of the adjacent second molar" },
  ],
  spaceAvailable: [
    { id: "classI", label: "Class I \u2013 adequate space between the ramus and the distal of the second molar" },
    { id: "classII", label: "Class II \u2013 available space is less than the mesiodistal crown diameter of the third molar" },
    { id: "classIII", label: "Class III \u2013 most or all of the third molar lies within the ramus" },
  ],
  sinusProximity: [
    { id: "sinusSeparate", label: "Roots clearly separate from the sinus floor (more than 2 mm of bone)" },
    { id: "sinusClose", label: "Roots close to or abutting the sinus floor (2 mm or less)" },
    { id: "sinusInto", label: "Roots projecting into or superimposed on the antrum" },
  ],
  buccalPalatal: [
    { id: "buccal", label: "Buccal" },
    { id: "midAlveolar", label: "Mid-alveolar" },
    { id: "palatal", label: "Palatal" },
  ],
  /* Added 29 November 2026. In the only prospective cohort of upper third molar
     removals, impaction against the second molar was the one anatomical factor
     that survived multivariate adjustment - operative time +2.76 min (p=.010),
     surgeon-rated difficulty +0.65 (p=.003). Angulation, depth, distal space
     and sinus proximity were all significant bivariately and none of them held.
     It is the maxillary counterpart of the ramus relationship below. */
  secondMolarRelation: [
    { id: "smClear", label: "Clear of the second molar \u2013 an unobstructed path of exit" },
    { id: "smContact", label: "Contacting the crown of the second molar" },
    { id: "smImpacted", label: "Impacted against the distal root of the second molar" },
  ],
};

const SCORED_KEYS = Object.keys(OPTION_GROUPS);

const optionLabel = (group, id) => {
  const found = (OPTION_GROUPS[group] || []).find((o) => o.id === id);
  return found ? found.label : id;
};

/* Wording as it was previously stored, mapped back to an id. Keys are normalised
   so a dash or spacing change in the label cannot break the migration. */
const normalizeLabel = (s) =>
  String(s).replace(/[\u2013\u2014]/g, "-").replace(/\s+/g, " ").trim().toLowerCase();

const LEGACY_LABEL_TO_ID = {};
Object.keys(OPTION_GROUPS).forEach((group) => {
  LEGACY_LABEL_TO_ID[group] = {};
  OPTION_GROUPS[group].forEach((o) => {
    LEGACY_LABEL_TO_ID[group][normalizeLabel(o.label)] = o.id;
  });
});

/* Named ids used by the scoring tables and the findings. */
const ROOT_CURVED = "curved";
const DEPTH_A = "depthA";
const DEPTH_B = "depthB";
const DEPTH_C = "depthC";
const SPACE_I = "classI";
const SPACE_II = "classII";
const SPACE_III = "classIII";
const SINUS_SEPARATE = "sinusSeparate";
const SINUS_CLOSE = "sinusClose";
const SINUS_INTO = "sinusInto";
const POS_BUCCAL = "buccal";
const POS_MID = "midAlveolar";
const POS_PALATAL = "palatal";
const ANG_MESIOANGULAR = "mesioangular";
const ANG_HORIZONTAL = "horizontal";
const SM_CLEAR = "smClear";
const SM_CONTACT = "smContact";
const SM_IMPACTED = "smImpacted";



/* Used only to keep the page and its PDF maker from the same release. It is no longer
   shown (30 December 2026): what a clinician needs to know is when the guidance was
   last checked, and a record needs the day the tool last changed. */
const APP_VERSION = "1.13.2";
/* The day the UK guidance below was last read against this tool. Change it only when
   that has been done again. */
const CHECKED = "30 December 2026";
/* The day the tool last changed. The About page gives the same date, with what changed. */
const UPDATED = "30 December 2026";

/* The PDF maker (src/pdf.js) is fetched when a summary opens, not with the page.
   The version in the address keeps a page and its PDF maker from the same
   release: sw.js answers from its saved copy, which may be a release behind. A
   failed fetch is retried under a new address, because browsers may remember
   the failure for as long as the page stays open. */
let pdfMaker = null;
let pdfTries = 0;
const loadPdfMaker = () => {
  if (!pdfMaker) {
    const address = `${HOME}pdf.js?v=${APP_VERSION}${pdfTries ? `&try=${pdfTries}` : ""}`;
    pdfMaker = import(address).catch((e) => {
      pdfMaker = null;
      pdfTries += 1;
      throw e;
    });
  }
  return pdfMaker;
};

const STORAGE_KEY = "third-molar-assessment-state-v1";
const HISTORY_KEY = "third-molar-assessment-history-v1";
/* The clinician's own name, not patient data and not part of any one assessment,
   so it is stored separately and survives starting a new one. */
const ASSESSOR_KEY = "third-molar-assessment-assessor-v1";
/* A step's answer in a few words, for the line above the next question. */
const SHORT = {
  depthA: "Occlusal", depthB: "Middle", depthC: "Deep",
  classI: "Class I", classII: "Class II", classIII: "Class III",
  sinusSeparate: "Clear", sinusClose: "Close", sinusInto: "Into the antrum",
  smClear: "Clear", smContact: "Contacting", smImpacted: "Impacted",
};
const REASON_SHORT = {
  pericoronitisOnce: "Pericoronitis", pericoronitis: "Pericoronitis", caries: "Caries", secondMolar: "Second molar", periodontal: "Periodontal disease",
  periapical: "Pulp or periapical infection", resorption: "Resorption", fractured: "Fractured tooth", pathology: "Cyst or tumour",
  medical: "Before medical treatment", surgical: "Other jaw surgery", highRisk: "High risk of disease", access: "Access to care",
  other: "Another reason",
};
const shortAnswer = (ans, key) => {
  /* One finding by name if it is short enough to read at a glance: the longest,
     on cancer drugs, would be four lines above the next question. */
  const list = (items, ids) => {
    const only = ids.length === 1 ? labelFor(items, ids[0]) : "";
    return !ids.length ? "None" : only && only.length <= 48 ? only : `${ids.length} recorded`;
  };
  const pick = (group) => SHORT[ans[group]] || optionLabel(group, ans[group]);
  switch (key) {
    case "tooth": return ["Tooth", ans.tooth];
    case "justification":
      return ["Reason", ans.reasons.length > 1 ? `${ans.reasons.length} recorded` : ans.reasons.length ? REASON_SHORT[ans.reasons[0]] : ans.justification];
    case "radiograph": return ["Radiograph", ans.radiograph];
    case "ageGroup": return ["Age", ans.ageGroup];
    case "medicalHistory":
      return ["Medical history", ans.medicalHistory === "Yes" && ans.medicalItems.length ? list(MEDICAL_ITEMS_ALL, ans.medicalItems) : ans.medicalHistory];
    case "socialHistory":
      return ["Smoker", ans.smoker, "Alcohol", ans.alcoholOver14 === "Yes" ? "Over 14 units" : ans.alcohol];
    case "mouthOpening": return ["Limited opening", ans.mouthOpening];
    case "crownState": return ["Crown", list(CROWN_STATE, ans.crownState)];
    case "rootMorphology": return ["Roots", pick(key)];
    case "angulation": return ["Angulation", pick(key)];
    case "depth": return ["Depth", pick(key)];
    case "spaceAvailable": return ["Space", pick(key)];
    case "secondMolarRelation": return ["Second molar", pick(key)];
    case "sinusProximity": return ["Sinus", pick(key)];
    case "buccalPalatal": return ["Position", pick(key)];
    case "ianSigns": return ["Nerve signs", list(IAN_SIGNS, ans.ianSigns)];
    case "tuberosityRisk": return ["Tuberosity", list(TUBEROSITY_RISKS, ans.tuberosityRisk)];
    default: return null;
  }
};

const RADIOGRAPHIC_KEYS = ["rootMorphology", "angulation", "depth", "spaceAvailable",
                          "sinusProximity", "buccalPalatal", "ianSigns",
                          "secondMolarRelation", "tuberosityRisk"];

/* The last step that is actually shown for a given set of answers: steps from the
   other arch, and radiographic steps skipped for want of a radiograph, do not count.
   Takes answers as an argument so it can be used for a history entry rather than
   only for the assessment currently in progress. */
/* Ids recorded by an earlier version of the tool may no longer exist in these
   lists. Looking them up must never throw: an unrecognised id in saved data used
   to take the whole app down, and because the data persists, it stayed down. */
const KNOWN_IDS = (list) => list.map((x) => x.id);
const labelFor = (list, id) => {
  const found = list.find((x) => x.id === id);
  return found ? found.label : `Unrecognised entry (${id})`;
};
const keepKnownIds = (list, ids) =>
  Array.isArray(ids) ? ids.filter((id) => KNOWN_IDS(list).includes(id)) : [];

/* Answers arriving from localStorage - saved progress or a history entry - are
   not trusted: the id lists they were recorded against may have moved on.
   Option strings are also normalised: the available-space options contain a dash,
   which changed from an em dash to an en dash, and those strings are the keys of
   the scoring table. Without this, a previously saved assessment would reopen with
   no surgical difficulty score at all. */
const normalizeDashes = (v) => (typeof v === "string" ? v.replace(/\u2014/g, "\u2013") : v);

const sanitizeAnswers = (a) => {
  if (!a || typeof a !== "object") return {};
  const out = {};
  Object.keys(a).forEach((k) => {
    out[k] = k === "radiographImage" ? a[k] : normalizeDashes(a[k]);
  });
  // Assessments saved before the move to stable ids hold the wording itself.
  // Anything that still cannot be read is cleared, but the fact is recorded so
  // the summary can say so rather than quietly dropping a scored answer.
  const unreadable = [];
  SCORED_KEYS.forEach((k) => {
    const v = out[k];
    if (typeof v !== "string" || !v) return;
    if (OPTION_GROUPS[k].some((o) => o.id === v)) return;
    const migrated = LEGACY_LABEL_TO_ID[k][normalizeLabel(v)];
    if (!migrated) unreadable.push(k);
    out[k] = migrated || null;
  });
  // Keep what an earlier load already found unreadable: that load cleared the
  // answer, so this one cannot detect it again. Dropped once re-entered.
  const earlier = Array.isArray(a.unreadableAnswers)
    ? a.unreadableAnswers.filter((k) => SCORED_KEYS.includes(k) && !out[k])
    : [];
  out.unreadableAnswers = [...new Set([...earlier, ...unreadable])];
  return {
    ...out,
    reasons: keepKnownIds(REASONS, a.reasons),
    medicalItems: keepKnownIds(MEDICAL_ITEMS_ALL, a.medicalItems),
    ianSigns: keepKnownIds(IAN_SIGNS, a.ianSigns),
    tuberosityRisk: keepKnownIds(TUBEROSITY_RISKS, a.tuberosityRisk),
    crownState: keepKnownIds(CROWN_STATE, a.crownState),
    /* A record saved before v1.7.0 has no crownState at all. Reading that as an
       empty list would let the summary claim "no tooth-related contraindication
       was recorded" for a question that was never asked, so the gap is carried
       as a flag until the step is answered (the unreadableAnswers pattern). */
    crownStateUnasked: a.crownStateUnasked === true || !Array.isArray(a.crownState),
  };
};

const stepIsActive = (ans, i) => {
  const s = STEPS[i];
  if (!s) return false;
  if (s.arch && s.arch !== archOfTooth(ans.tooth)) return false;
  if (ans.radiograph === "No" && RADIOGRAPHIC_KEYS.includes(s.key)) return false;
  return true;
};

/* The first question that applies and has not been answered, or -1. */
const firstGap = (ans) => STEPS.findIndex((st, i) => stepIsActive(ans, i) && !isAnswered(ans, st.key));

const lastActiveStepFor = (ans) => {
  for (let i = STEPS.length - 1; i >= 0; i--) if (stepIsActive(ans, i)) return i;
  return 0;
};

/* A step index restored from localStorage may no longer be showable: the arch may
   have changed, the radiograph answer may have skipped it, or the save may predate
   a reordering of STEPS, in which case the index means something else entirely.
   Fall back to the nearest earlier step that these answers can actually show. */
const validStepFor = (ans, step) => {
  const i = Number.isInteger(step) && step >= 0 ? Math.min(step, STEPS.length - 1) : 0;
  if (stepIsActive(ans, i)) return i;
  for (let j = i - 1; j >= 0; j--) if (stepIsActive(ans, j)) return j;
  for (let j = 0; j < STEPS.length; j++) if (stepIsActive(ans, j)) return j;
  return 0;
};

function loadHistory() {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(arr)) return [];
    // Anything that is not an entry object with a date is dropped rather than
    // allowed to crash the list. Entries without an id get a stable one from
    // their position, which is saved with the next change to the history, so
    // Delete removes that one entry rather than every id-less entry.
    return arr
      .filter((h) => h && typeof h === "object" && !Array.isArray(h) && h.date)
      .map((h, i) => (h.id != null ? h : { ...h, id: `legacy-${i}` }));
  } catch (e) {
    return [];
  }
}

/* A new assessment, with the clinician's name carried over. */
function freshAnswers() {
  return { ...INITIAL_ANSWERS, assessor: loadAssessor() };
}

function loadAssessor() {
  try {
    return localStorage.getItem(ASSESSOR_KEY) || "";
  } catch (e) {
    return "";
  }
}

function saveAssessor(name) {
  try {
    localStorage.setItem(ASSESSOR_KEY, name);
  } catch (e) {}
}

function saveHistory(arr) {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(arr.slice(0, 20)));
  } catch (e) {}
}

const INITIAL_ANSWERS = {
  unreadableAnswers: [],
  tooth: null,
  ageGroup: null,
  justification: null,
  reasons: [],
  radiograph: null,
  radiographImage: null,
  medicalHistory: null,
  medicalItems: [],
  smoker: null,
  alcohol: null,
  alcoholOver14: null,
  rootMorphology: null,
  angulation: null,
  depth: null,
  spaceAvailable: null,
  sinusProximity: null,
  buccalPalatal: null,
  secondMolarRelation: null,
  ianSigns: [],
  tuberosityRisk: [],
  mouthOpening: null,
  crownState: [],
  crownStateUnasked: false,
  assessor: "",
};

function loadSavedState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    return parsed;
  } catch (e) {
    return null;
  }
}

function savedHasProgress(saved) {
  if (!saved) return false;
  if (saved.step > 0 || saved.halted || saved.finished) return true;
  const a = saved.answers || {};
  return a.tooth != null || a.justification != null;
}

/* ---------- shared UI atoms ----------
   Defined at module scope on purpose. Declaring them inside the component made
   React treat them as a new component type on every render, remounting the whole
   question body each time state changed. */
const Tag = ({ children }) => (
  <span
    style={{
      fontFamily: mono,
      fontSize: 11,
      letterSpacing: "0.06em",
      textTransform: "uppercase",
      color: tealDeep,
      background: "#E7EEF9",
      border: `1px solid #C9D9F0`,
      borderRadius: 4,
      padding: "3px 7px",
    }}
  >
    {children}
  </span>
);

const YesNo = ({ value, onChange }) => (
  <div style={{ display: "flex", gap: 12, marginTop: 22 }}>
    {["Yes", "No"].map((opt) => (
      <button
        key={opt}
        type="button"
        aria-pressed={value === opt}
        onClick={() => onChange(opt)}
        style={{
          fontFamily: sans,
          fontSize: 15,
          fontWeight: 600,
          padding: "12px 28px",
          borderRadius: 8,
          cursor: "pointer",
          border: `1.5px solid ${value === opt ? tealDeep : border}`,
          background: value === opt ? teal : surface,
          color: value === opt ? "#fff" : ink,
          transition: "all 120ms ease",
        }}
      >
        {opt}
      </button>
    ))}
  </div>
);

/* Options may be plain strings, or { id, label } objects for questions whose
   answers are stored as stable ids rather than as the wording shown on screen. */
const SingleSelect = ({ options, value, onChange }) => (
  <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 22 }}>
    {options.map((raw) => {
      const opt = typeof raw === "string" ? raw : raw.id;
      const text = typeof raw === "string" ? raw : raw.label;
      return (
      <button
        key={opt}
        type="button"
        aria-pressed={value === opt}
        onClick={() => onChange(opt)}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          textAlign: "left",
          fontFamily: sans,
          fontSize: 15,
          padding: "13px 16px",
          borderRadius: 8,
          cursor: "pointer",
          border: `1.5px solid ${value === opt ? tealDeep : border}`,
          background: value === opt ? "#E8EEF9" : surface,
          color: ink,
        }}
      >
        {value === opt ? (
          <CheckCircle2 size={17} color={teal} style={{ flexShrink: 0 }} />
        ) : (
          <Circle size={17} color={inkSoft} style={{ flexShrink: 0, opacity: 0.5 }} />
        )}
        {text}
      </button>
      );
    })}
  </div>
);

const MultiSelect = ({ items, values, onToggle }) => (
  <div className="tma-checks" style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 22 }}>
    {items.map((it) => {
      const checked = values.includes(it.id);
      return (
        <button
          key={it.id}
          type="button"
          aria-pressed={checked}
          onClick={() => onToggle(it.id)}
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            textAlign: "left",
            fontFamily: sans,
            fontSize: 15,
            padding: "13px 16px",
            borderRadius: 8,
            cursor: "pointer",
            border: `1.5px solid ${checked ? tealDeep : border}`,
            background: checked ? "#E8EEF9" : surface,
            color: ink,
          }}
        >
          {checked ? (
            <CheckSquare size={17} color={teal} style={{ flexShrink: 0 }} />
          ) : (
            <Square size={17} color={inkSoft} style={{ flexShrink: 0, opacity: 0.5 }} />
          )}
          {it.label}
        </button>
      );
    })}
  </div>
);


/* How many options of a checklist are still hidden under the pinned bar on a
   phone. "None of these" should not be said of options nobody has seen. */
function useHiddenChecks(active, screen) {
  const [hidden, setHidden] = useState(0);
  useEffect(() => {
    if (!active) {
      setHidden(0);
      return undefined;
    }
    const count = () => {
      const bar = document.querySelector(".tma-nav");
      const pinned = bar && getComputedStyle(bar).position === "sticky";
      const edge = pinned ? bar.getBoundingClientRect().top : window.innerHeight;
      const rows = [...document.querySelectorAll(".tma-checks > button")];
      setHidden(rows.filter((r) => { const b = r.getBoundingClientRect(); return (b.top + b.bottom) / 2 > edge; }).length);
    };
    count();
    window.addEventListener("scroll", count, { passive: true });
    window.addEventListener("resize", count);
    return () => {
      window.removeEventListener("scroll", count);
      window.removeEventListener("resize", count);
    };
  }, [active, screen]);
  return hidden;
}

const NavBar = ({ onBack, onNext, canGoBack, canGoNext, label, hidden }) => (
  <div className="tma-nav" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, marginTop: 30 }}>
    {canGoBack ? (
      <button
        type="button"
        onClick={onBack}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
          fontFamily: sans,
          fontSize: 14,
          color: inkSoft,
          background: "transparent",
          border: "none",
          padding: "11px 12px 11px 0",
          cursor: "pointer",
        }}
      >
        <ArrowLeft size={16} /> Back
      </button>
    ) : (
      <span />
    )}
    {hidden > 0 && (
      <button
        type="button"
        onClick={() => {
          const rows = document.querySelectorAll(".tma-checks > button");
          const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
          rows[rows.length - 1].scrollIntoView({ block: "center", behavior: still ? "auto" : "smooth" });
        }}
        style={{ fontFamily: sans, fontSize: 13, fontWeight: 600, color: teal, background: "transparent", border: "none", padding: "11px 4px", marginLeft: "auto", whiteSpace: "nowrap", cursor: "pointer" }}
      >
        {hidden} more below ↓
      </button>
    )}
    {canGoNext ? (
      <button
        type="button"
        onClick={onNext}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
          fontFamily: sans,
          fontSize: 14,
          fontWeight: 600,
          color: "#fff",
          background: tealDeep,
          border: "none",
          borderRadius: 8,
          padding: "11px 20px",
          cursor: "pointer",
        }}
      >
        {label} <ArrowRight size={16} />
      </button>
    ) : (
      <span style={{ fontFamily: sans, fontSize: 13, color: inkSoft, textAlign: "right", lineHeight: 1.4, padding: "11px 0" }}>
        {hidden > 0 ? "Choose an answer" : "Choose an answer to move on"}
      </span>
    )}
  </div>
);

/* The four third molars as they sit on a chart. On the cover it is the first
   question; on the tooth step it changes the answer. */
const ToothPicker = ({ value, onChange }) => (
  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginTop: 18, maxWidth: 440 }}>
    {TEETH.map((tooth) => (
      <button
        key={tooth}
        type="button"
        aria-pressed={value === tooth}
        onClick={() => onChange(tooth)}
        style={{
          fontFamily: sans,
          fontSize: 15,
          color: ink,
          background: value === tooth ? "#E8EEF9" : surface,
          border: `1.5px solid ${value === tooth ? tealDeep : border}`,
          borderRadius: 10,
          padding: "18px 10px",
          minHeight: 62,
          cursor: "pointer",
        }}
      >
        <strong style={{ fontSize: 18, fontWeight: 700 }}>{tooth.slice(0, 2)}</strong>{tooth.slice(2)}
      </button>
    ))}
  </div>
);

function ThirdMolarAssessment() {
  const [saved] = useState(loadSavedState);
  // Lazy initialisers: restoring and sanitising the saved answers is first-render
  // work, and running it in the component body repeated it on every render.
  const [answers, setAnswers] = useState(() =>
    saved && saved.answers
      ? { ...INITIAL_ANSWERS, ...sanitizeAnswers(saved.answers) }
      : freshAnswers()
  );
  const [step, setStep] = useState(() => (saved ? validStepFor(answers, saved.step) : 0));
  const [halted, setHalted] = useState(saved ? !!saved.halted : false);
  const [finished, setFinished] = useState(saved ? !!saved.finished : false);
  const [showRestoredNote, setShowRestoredNote] = useState(savedHasProgress(saved));
  const [history, setHistory] = useState(loadHistory);
  const [openedFromHistory, setOpenedFromHistory] = useState(saved ? !!saved.openedFromHistory : false);
  // Null while an assessment is live (the PDF then uses completedOn); set to the
  // recorded date when a past assessment is reopened from history.
  const [assessedOn, setAssessedOn] = useState(saved && saved.assessedOn ? saved.assessedOn : null);
  const [showReferences, setShowReferences] = useState(false);
  // The cover page always shows on load, even when there is saved progress.
  // Dropping someone straight back into a half-finished assessment hides the fact
  // that it is half-finished; the cover page offers it as an explicit Resume
  // instead, so restarting is equally available.
  const [started, setStarted] = useState(false);
  // When the assessment was completed, so the history entry and PDF carry that
  // date rather than the day "Start new" or "Download PDF" is later pressed.
  // Old saved progress has none; those fall back to today.
  const [completedOn, setCompletedOn] = useState(saved && saved.completedOn ? saved.completedOn : null);
  // Came from a "Change" link on the summary, so go straight back to it.
  const [editing, setEditing] = useState(false);
  // A further tooth for the same patient: the steps about the patient are
  // already answered and are passed over on the way forward.
  const [carried, setCarried] = useState(saved ? !!saved.carried : false);
  const moveTimer = useRef(null);
  const lastMove = useRef(0);
  // The referral text for the assessment on screen, once it has been asked for, and
  // whether it is open. Not saved: it is written from the answers, which are.
  const [referral, setReferral] = useState(null);
  const [referralOpen, setReferralOpen] = useState(false);
  const [copied, setCopied] = useState("");

  /* Moving between screens is a navigation, but nothing in the DOM says so: focus
     stays on the button that was pressed and the scroll position is left where it
     was. A screen reader therefore announces nothing, and on a long step - the
     medical history checklist, or a diagram step on a phone - the next question
     can render below the fold. Move focus to the new heading and return to the top.
     Skipped on first render, so it neither steals focus on load nor fights the
     restored-session banner. */
  const viewKey = showReferences ? "references" : halted ? "halt" : finished ? "summary" : `step-${step}`;
  useEffect(() => { setCopied(""); }, [viewKey]);
  const forgetReferral = () => {
    setReferral(null);
    setReferralOpen(false);
  };
  const isFirstView = useRef(true);
  useEffect(() => {
    if (isFirstView.current) {
      isFirstView.current = false;
      return;
    }
    const root = document.getElementById("root");
    const heading = root && root.querySelector("h2");
    if (heading) {
      heading.setAttribute("tabindex", "-1");
      heading.focus({ preventScroll: true });
    }
    window.scrollTo(0, 0);
  }, [viewKey]);
  useEffect(() => () => clearTimeout(moveTimer.current), [viewKey]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ step, answers, halted, finished, openedFromHistory, started, assessedOn, completedOn, carried }));
    } catch (e) {
      // Likely quota exceeded due to the radiograph image; retry without it.
      try {
        const { radiographImage, ...rest } = answers;
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ step, answers: rest, halted, finished, openedFromHistory, started, assessedOn, completedOn, carried }));
      } catch (e2) {
        // Storage unavailable (e.g. private browsing) \u2013 continue without persistence.
      }
    }
  }, [step, answers, halted, finished, openedFromHistory, started, assessedOn, completedOn, carried]);

  /* Fetch ahead, so nothing is waited for: the drawings for this arch once a
     tooth is picked, and the PDF maker once a summary is open. */
  useEffect(() => {
    if (!started || !answers.tooth || answers.radiograph === "No") return;
    PICTURES[archOfTooth(answers.tooth)].forEach((src) => {
      new Image().src = src;
    });
  }, [started, answers.tooth, answers.radiograph]);
  useEffect(() => {
    if (started && finished) loadPdfMaker().catch(() => {});
  }, [started, finished]);

  const withAnswer = (prev, key, value) => {
    // Re-answering a step that could not be read is exactly what the summary
    // warning asks for, so the warning has to go with it.
    const a =
      prev.unreadableAnswers && prev.unreadableAnswers.includes(key)
        ? { ...prev, unreadableAnswers: prev.unreadableAnswers.filter((k) => k !== key) }
        : prev;

    if (key === "radiograph" && value === "No") {
      return {
        ...a,
        radiograph: "No",
        radiographImage: null,
        rootMorphology: null,
        angulation: null,
        depth: null,
        spaceAvailable: null,
        sinusProximity: null,
        buccalPalatal: null,
        secondMolarRelation: null,
        ianSigns: [],
        tuberosityRisk: [],
      };
    }
    if (key === "alcohol" && value === "No") {
      return { ...a, alcohol: "No", alcoholOver14: null };
    }
    // Switching arch mid-assessment: answers belonging to the arch being left
    // are no longer applicable and must not survive into the summary.
    if (key === "tooth" && archOfTooth(value) !== archOfTooth(a.tooth)) {
      return {
        ...a,
        tooth: value,
        spaceAvailable: null,
        ianSigns: [],
        sinusProximity: null,
        buccalPalatal: null,
        secondMolarRelation: null,
        tuberosityRisk: [],
      };
    }
    return { ...a, [key]: value };
  };
  const set = (key, value) => setAnswers((prev) => withAnswer(prev, key, value));

  /* Taps on the questions come through here. */
  const tooSoon = () => performance.now() - lastMove.current < GUARD_MS;
  const choose = (key, value) => {
    if (tooSoon()) return;
    const next = withAnswer(answers, key, value);
    setAnswers(next);
    clearTimeout(moveTimer.current);
    const at = STEPS[step].key;
    if (WAIT_FOR_CONTINUE[key] === value || !isAnswered(next, at)) return;
    // Only the first time through. Someone who has come back to look at an
    // answer, or to change it, moves on when they press Continue.
    if (isAnswered(answers, at) && !editing) return;
    lastMove.current = performance.now();
    moveTimer.current = setTimeout(() => moveOn(next), HOLD_MS);
  };
  const toggleInList = (key, id) => {
    if (tooSoon()) return;
    setAnswers((a) => {
      const list = a[key];
      const cleared = CLEARS[id] || [];
      return {
        ...a,
        [key]: list.includes(id) ? list.filter((x) => x !== id) : [...list.filter((x) => !cleared.includes(x)), id],
        // Answering the crown step is what the "not asked" summary row asks for.
        ...(key === "crownState" ? { crownStateUnasked: false } : {}),
      };
    });
  };

  /* A reason ticked is a justification; "no clear reason" is the opposite, and
     clears them. Neither moves on by itself: there may be a second reason, and
     "no" stops the assessment. */
  const toggleReason = (id) => {
    if (tooSoon()) return;
    setAnswers((a) => {
      const reasons = a.reasons.includes(id) ? a.reasons.filter((x) => x !== id) : [...a.reasons, id];
      return { ...a, reasons, justification: reasons.length ? "Yes" : null };
    });
  };
  const noReason = () => {
    if (tooSoon()) return;
    setAnswers((a) => ({ ...a, reasons: [], justification: a.justification === "No" ? null : "No" }));
  };

  /* A new patient. With a tooth, as from the cover, the tooth question is
     already answered and the assessment opens on the one after it. */
  const restart = (tooth) => {
    lastMove.current = performance.now();
    archiveCurrent();
    forgetReferral();
    setOpenedFromHistory(false);
    setAssessedOn(null);
    setCompletedOn(null);
    setEditing(false);
    setCarried(false);
    setStarted(true);
    setAnswers({ ...freshAnswers(), tooth: tooth || null });
    setStep(tooth ? 1 : 0);
    setHalted(false);
    setFinished(false);
    setShowRestoredNote(false);
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch (e) {}
  };

  const restoredBanner = showRestoredNote ? (
    <div
      className="tma-noprint"
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 12,
        flexWrap: "wrap",
        background: "#EDF3FC",
        border: `1px solid ${border}`,
        borderRadius: 8,
        padding: "10px 14px",
        marginBottom: 22,
      }}
    >
      <span style={{ fontFamily: sans, fontSize: 13, color: ink }}>
        An unfinished assessment was restored from this browser.
      </span>
      <button
        type="button"
        onClick={() => restart()}
        style={{
          fontFamily: sans,
          fontSize: 13,
          fontWeight: 600,
          color: tealDeep,
          background: "transparent",
          border: "none",
          cursor: "pointer",
          padding: 0,
          textDecoration: "underline",
        }}
      >
        Start again instead
      </button>
    </div>
  ) : null;

  const archiveCurrent = () => {
    if (!finished || openedFromHistory) return;
    const { radiographImage, ...rest } = answers;
    const s = computeSurgicalDifficultyScore();
    const entry = {
      id: Date.now(),
      date: completedOn || new Date().toISOString(),
      tooth: answers.tooth,
      total: s ? s.total : null,
      category: s ? s.category : answers.radiograph === "No" ? "Provisional (no radiograph)" : incompleteScoreText(),
      version: APP_VERSION,
      answers: rest,
    };
    const next = [entry, ...history].slice(0, 20);
    setHistory(next);
    saveHistory(next);
  };

  /* Another wisdom tooth in the same patient. What belongs to the patient comes
     across; everything about the tooth is asked again. Until 24 December 2026
     only the same tooth on the other side could be reached like this, and the
     answers that had come across still had to be stepped through one by one. */
  const nextTooth = (tooth) => {
    lastMove.current = performance.now();
    archiveCurrent();
    forgetReferral();
    setOpenedFromHistory(false);
    setAssessedOn(null);
    setCompletedOn(null);
    setEditing(false);
    setCarried(true);
    setAnswers({
      ...freshAnswers(),
      tooth,
      ageGroup: answers.ageGroup,
      medicalHistory: answers.medicalHistory,
      medicalItems: answers.medicalItems,
      smoker: answers.smoker,
      alcohol: answers.alcohol,
      alcoholOver14: answers.alcoholOver14,
      mouthOpening: answers.mouthOpening,
      assessor: answers.assessor,
    });
    setStep(1);
    setHalted(false);
    setFinished(false);
    setShowRestoredNote(false);
  };

  // Anything recorded beyond the tooth itself counts as work that would be lost.
  const hasWorkInProgress = () => {
    if (finished || openedFromHistory) return false;
    return Object.keys(INITIAL_ANSWERS).some((k) => {
      // The assessor name is remembered between assessments, so it is not work.
      if (k === "tooth" || k === "unreadableAnswers" || k === "crownStateUnasked" || k === "assessor") return false;
      const v = answers[k];
      if (Array.isArray(v)) return v.length > 0;
      return v !== INITIAL_ANSWERS[k];
    });
  };

  const openHistoryEntry = (entry) => {
    if (
      hasWorkInProgress() &&
      !window.confirm(
        "Opening a previous assessment will discard the assessment currently in progress. Continue?"
      )
    ) {
      return;
    }
    const entryAnswers = { ...INITIAL_ANSWERS, ...sanitizeAnswers(entry.answers) };
    forgetReferral();
    setAnswers(entryAnswers);
    setEditing(false);
    setCarried(false);
    setStarted(true);
    setStep(lastActiveStepFor(entryAnswers));
    setHalted(false);
    setFinished(true);
    setShowRestoredNote(false);
    setOpenedFromHistory(true);
    setAssessedOn(entry.date || null);
  };

  /* A shared clinic device accumulates up to twenty assessments with no way to
     remove them all. Deleting them one at a time was the only option. */
  const clearAllHistory = () => {
    setHistory([]);
    saveHistory([]);
  };

  const deleteHistoryEntry = (id) => {
    const next = history.filter((h) => h.id !== id);
    setHistory(next);
    saveHistory(next);
  };

  const arch = archOfTooth(answers.tooth);
  // Steps belonging to the other arch are hidden outright - they are not
  // relevant to this tooth. Steps skipped for want of a radiograph stay
  // visible but struck through, so it is clear why they were passed over.
  const stepOtherArch = (i) => !!STEPS[i].arch && STEPS[i].arch !== arch;
  const stepSkipped = (i) => {
    const s = STEPS[i];
    if (s.arch && s.arch !== arch) return true;
    if (answers.radiograph === "No" && RADIOGRAPHIC_KEYS.includes(s.key)) return true;
    return false;
  };

  const nextActiveIndex = (from, dir) => {
    let i = from + dir;
    while (i >= 0 && i < STEPS.length && stepSkipped(i)) i += dir;
    return i;
  };

  /* The step after `from` for these answers. On a further tooth for the same
     patient, the steps about the patient are passed over: they are answered. */
  const stepAfter = (ans, from) => {
    let i = from + 1;
    while (
      i < STEPS.length &&
      (!stepIsActive(ans, i) ||
        (carried && PATIENT_STEPS.includes(STEPS[i].key) && isAnswered(ans, STEPS[i].key)))
    ) i += 1;
    return i;
  };

  const showSummary = () => {
    setEditing(false);
    setFinished(true);
    setCompletedOn(new Date().toISOString());
  };

  /* Forward, with the answers as they now stand. */
  const moveOn = (ans) => {
    const key = STEPS[step].key;
    setShowRestoredNote(false);
    if (key === "justification" && ans.justification === "No") {
      setHalted(true);
      return;
    }
    // Leaving the crown step with nothing ticked is an answer: none present.
    if (key === "crownState" && ans.crownStateUnasked) setAnswers((a) => ({ ...a, crownStateUnasked: false }));
    if (editing) {
      const gap = firstGap(ans);
      if (gap === -1) {
        showSummary();
        return;
      }
      // The change opened questions that were not asked before - the other arch,
      // or a radiograph that is now available - so carry on from the first one
      // as usual, checklists included, instead of jumping back to the summary.
      setEditing(false);
      setStep(gap);
      return;
    }
    const next = stepAfter(ans, step);
    if (next < STEPS.length) {
      setStep(next);
      return;
    }
    // However this step was reached, no summary while a question is unanswered.
    const gap = firstGap(ans);
    if (gap === -1) showSummary();
    else setStep(gap);
  };
  const goNext = () => {
    if (tooSoon()) return;
    lastMove.current = performance.now();
    clearTimeout(moveTimer.current);
    moveOn(answers);
  };
  const goBack = () => {
    clearTimeout(moveTimer.current);
    setStep((s) => Math.max(0, nextActiveIndex(s, -1)));
  };

  /* From a row of the summary to its question, and straight back. An assessment
     opened from history becomes a live one, as "Back to questions" makes it. */
  const change = (key) => {
    setEditing(true);
    setFinished(false);
    setOpenedFromHistory(false);
    setAssessedOn(null);
    setCompletedOn(null);
    setStep(STEPS.findIndex((st) => st.key === key));
  };

  /* Browser Back and Forward move between screens (23 Dec 2026). Each screen
     the clinician moves to adds one history entry; going back restores that
     screen with the answers as they now stand. Back from the first screen of
     an assessment returns to the cover, which offers Resume. */
  const keyOf = (st) =>
    st.refs ? "references" : !st.started ? "cover" : st.halted ? "halt" : st.finished ? "summary" : `step-${st.step}`;
  const navSnap = { started, step, finished, halted, refs: showReferences };
  const navKey = keyOf(navSnap);
  useEffect(() => {
    try {
      const cur = window.history.state && window.history.state.tma;
      if (cur && keyOf(cur) === navKey) return; // arrived here by Back or Forward
      if (!cur) window.history.replaceState({ tma: navSnap }, "");
      else window.history.pushState({ tma: navSnap }, "");
    } catch (e) {
      // file:// or a sandboxed frame: the in-page buttons still work
    }
  }, [navKey]);
  useEffect(() => {
    const onPop = (e) => {
      const st = e.state && e.state.tma;
      if (!st) return;
      clearTimeout(moveTimer.current);
      setEditing(false);
      setShowReferences(!!st.refs);
      setHalted(!!st.halted);
      setFinished(!!st.finished);
      setStarted(!!st.started);
      if (typeof st.step === "number") setStep(validStepFor(answers, st.step));
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [answers]);

  const hiddenChecks = useHiddenChecks(
    started && !finished && !halted && !showReferences &&
      (CHECKLISTS.includes(STEPS[step].key) || STEPS[step].key === "justification" ||
        (STEPS[step].key === "medicalHistory" && answers.medicalHistory === "Yes")),
    step
  );

  /* ---------- summary logic ---------- */
  /* ---------- surgical difficulty score ---------- */
  // Mandibular: disto-angular is the hardest (restricted access, distal path of exit).
  const ANGULATION_POINTS_LOWER = {
    vertical: 1,
    mesioangular: 2,
    horizontal: 3,
    distoangular: 4,
  };
  // Maxillary: vertical and disto-angular are the easiest, mesio-angular harder -
  // the bone to be removed lies posteriorly and is denser. Not a straight reversal:
  // vertical remains the easiest in both arches.
  const ANGULATION_POINTS_UPPER = {
    vertical: 1,
    distoangular: 2,
    mesioangular: 3,
    horizontal: 4,
  };
  const SINUS_POINTS = {
    [SINUS_SEPARATE]: 1,
    [SINUS_CLOSE]: 2,
    [SINUS_INTO]: 3,
  };
  const DEPTH_POINTS = { [DEPTH_A]: 1, [DEPTH_B]: 2, [DEPTH_C]: 3 };
  const SPACE_POINTS = { [SPACE_I]: 1, [SPACE_II]: 2, [SPACE_III]: 3 };
  const SECOND_MOLAR_POINTS = { [SM_CLEAR]: 1, [SM_CONTACT]: 2, [SM_IMPACTED]: 3 };

  const REFERRAL_TIERS = [
    "Suitable for removal by a general dental practitioner.",
    "Refer to a Dentist with Special Interest (DWSI) in Oral Surgery.",
    "Refer to a Dentist with Special Interest (DWSI) in Oral Surgery, or a Specialist Oral Surgeon.",
    "Refer to a Specialist Oral Surgeon.",
  ];

  /* Referral tiers are bounded by the same score breaks as the difficulty
     categories, so the two scales on the summary cannot disagree:
       lower  3-4 minimal -> GDP   5-6 moderate -> DWSI   7-8 -> DWSI/Specialist   9-10 -> Specialist
       upper  3-5 minimal -> GDP   6-7 moderate -> DWSI   8-9 -> DWSI/Specialist   10   -> Specialist
     The high band is the one split across two tiers, which is where the
     clinical spread within a band is widest.

     The maxillary breaks sit one point higher at every boundary (29 November
     2026). They were the mandibular ones until then, which over-referred: in
     the only prospective upper-arch cohort, 86% of upper third molars came out
     with forceps and elevators alone, at a mean of 10.4 minutes and a mean
     surgeon-rated difficulty of 3.2 out of 10. A routine partially erupted
     upper eight was being sent to a specialist on thresholds derived from
     lower eights. These bands remain a local convention, not a validated
     threshold - see the evidence map. */
  const BANDS = {
    lower: { minimal: 4, moderate: 6, upperOfTier2: 8 },
    upper: { minimal: 5, moderate: 7, upperOfTier2: 9 },
  };
  const bands = () => BANDS[arch] || BANDS.lower;

  const tierFromTotal = (total) => {
    const b = bands();
    if (total <= b.minimal) return 0;
    if (total <= b.moderate) return 1;
    if (total <= b.upperOfTier2) return 2;
    return 3;
  };

  // Medical factors that set a minimum referral tier, independent of the surgical difficulty score
  const MEDICAL_REFERRAL_FLOOR = {
    chemoRadio: 3,
    haemophilia: 3,
    adrenal: 3,
    /* None for the drugs linked to MRONJ. Until 25 December 2026 a long course or an
       infusion set a minimum of a DWSI, and a drug for cancer a DWSI or Specialist.
       SDCEP finds no benefit in referring for the drug alone, and Aiden chose to
       follow it: the difficulty of the extraction decides. */
  };

  /* SDCEP's one addition: where the drug is for cancer, consider a specialist's opinion
     on the assessment and treatment plan. It is advice and not a referral, so it stands
     beside the suggested provider instead of raising it. Without it an easy tooth would
     read as suitable for a general dental practitioner, with nothing next to it. */
  const CONSULT_FOR_CANCER_DRUG =
    "Consider consulting a specialist about the assessment and treatment plan: a drug linked to MRONJ is recorded for cancer.";

  /* Everything that can set a minimum referral level, each with the words that
     explain it on the summary. One path, so a factor cannot raise the suggested
     provider without the summary being able to say which factor did it.
     Ordered by MEDICAL_ITEMS, then anatomy, so the listing is stable. */
  const referralFloorContributions = () => {
    const out = [];
    if (answers.medicalHistory === "Yes") {
      MEDICAL_ITEMS_ALL.forEach((item) => {
        if (!answers.medicalItems.includes(item.id)) return;
        const floor = MEDICAL_REFERRAL_FLOOR[item.id];
        if (floor != null) out.push({ label: item.label, floor });
      });
    }
    /* Sinus proximity stopped being a scored difficulty factor on 29 November
       2026 - the evidence for it is bivariate only - but roots lying in the
       antrum carry a real risk of oro-antral communication and of a root
       displaced into the sinus, and that should not turn on the difficulty
       score alone. It sets a floor instead of carrying points. */
    if (arch === "upper" && answers.sinusProximity === SINUS_INTO) {
      out.push({ label: "Roots projecting into the antrum", floor: 2 });
    }
    return out;
  };

  const getReferralRecommendation = (total) => {
    const surgicalTier = tierFromTotal(total);
    let tier = surgicalTier;
    referralFloorContributions().forEach((c) => {
      if (c.floor > tier) tier = c.floor;
    });
    // Name only the factors responsible for the tier finally arrived at, not
    // every factor that carries a floor, and not intermediate steps on the way up.
    const floorReasons =
      tier > surgicalTier
        ? referralFloorContributions().filter((c) => c.floor === tier).map((c) => c.label)
        : [];
    const forCancer = answers.medicalHistory === "Yes" && answers.medicalItems.includes("cancerBisphosphonates");
    return {
      text: REFERRAL_TIERS[tier],
      escalated: tier > surgicalTier,
      floorReasons,
      consult: forCancer && tier < REFERRAL_TIERS.length - 1 ? CONSULT_FOR_CANCER_DRUG : null,
    };
  };

  /* With no score, the referral minimum still applies on its own. Named for
     what it returns and not for where it comes from: the contributions include
     anatomy as well as the medical history, and while this was called
     getMedicalReferralFloor the panel that renders it told the clinician that
     roots in the antrum were a medical-history finding. */
  const getReferralFloor = () => {
    const contributions = referralFloorContributions();
    let tier = 0;
    contributions.forEach((c) => {
      if (c.floor > tier) tier = c.floor;
    });
    if (!tier) return null;
    return {
      text: REFERRAL_TIERS[tier],
      reasons: contributions.filter((c) => c.floor === tier).map((c) => c.label),
    };
  };

  // A radiograph was recorded but the score inputs are missing (e.g. an answer
  // from an earlier version that could not be read).
  const incompleteScoreText = () => {
    const keys = ["angulation", "depth", arch === "upper" ? "secondMolarRelation" : "spaceAvailable"];
    const missing = keys
      .filter((k) => !answers[k])
      .map((k) => {
        const label = STEPS.find((s) => s.key === k).label;
        return label.charAt(0).toLowerCase() + label.slice(1);
      });
    return missing.length ? `Incomplete \u2013 re-enter ${missing.join(", ")}` : "Incomplete";
  };

  const computeSurgicalDifficultyScore = () => {
    const upper = arch === "upper";
    const a = (upper ? ANGULATION_POINTS_UPPER : ANGULATION_POINTS_LOWER)[answers.angulation];
    const d = DEPTH_POINTS[answers.depth];
    /* Third factor differs by arch: the ramus relationship below, the
       relationship to the second molar above. Sinus proximity held that place
       until 29 November 2026, on evidence that turned out to be bivariate only;
       impaction against the second molar is the one anatomical factor that
       survived adjustment in the upper arch. Sinus proximity is still asked,
       still reported, and now sets a referral floor instead of carrying
       points. */
    const s = upper
      ? SECOND_MOLAR_POINTS[answers.secondMolarRelation]
      : SPACE_POINTS[answers.spaceAvailable];
    if (a == null || d == null || s == null) return null;
    const total = a + d + s;
    const b = bands();
    let category, level;
    if (total <= b.minimal) {
      category = "Minimal difficulty";
      level = "teal";
    } else if (total <= b.moderate) {
      category = "Moderate difficulty";
      level = "amber";
    } else {
      category = "High difficulty";
      level = "clay";
    }
    const referralInfo = getReferralRecommendation(total);
    return {
      angulationPoints: a,
      depthPoints: d,
      spacePoints: s,
      thirdFactorLabel: upper ? "Second molar" : "Available space",
      total,
      category,
      level,
      referral: referralInfo.text,
      referralEscalated: referralInfo.escalated,
      referralFloorReasons: referralInfo.floorReasons,
      referralConsult: referralInfo.consult,
    };
  };

  /* The referral sentence on a medical finding is derived from the same floor
     map that sets the suggested provider, so the advice a clinician reads and
     the provider the summary names cannot disagree. Until 29 November 2026 each
     advice text carried its own hand-written sentence and two of them were
     wrong: the cancer-dose antiresorptive item advised a Specialist Oral
     Surgeon while the ladder put it at DWSI, and the oral bisphosphonate item
     escalated to DWSI while saying nothing about referral at all. */
  const medicalAdvice = (id) => {
    const consideration = MEDICAL_CONSIDERATIONS[id];
    if (!consideration) return "";
    const floor = MEDICAL_REFERRAL_FLOOR[id];
    const parts = [consideration.text];
    if (floor != null) parts.push(REFERRAL_TIERS[floor]);
    if (consideration.setting) parts.push(consideration.setting);
    return parts.join(" ");
  };

  const buildSummary = () => {
    const findings = [];

    if (answers.radiograph === "No") {
      findings.push({
        level: "amber",
        text:
          `No radiograph was recorded. A periapical (PA) or an orthopantomogram (OPG/OPT) should be obtained to assess ${radiographShows(arch)} before extraction proceeds.`,
      });
    }

    const meds = answers.medicalHistory === "Yes" ? answers.medicalItems : [];

    // Ordered by MEDICAL_ITEMS so the most significant factors appear first.
    const combined = [ANTICOAGULANT_IDS, ANTIPLATELET_IDS].every((ids) => ids.some((id) => meds.includes(id)));
    let combinedShown = false;
    let mronjShown = false;
    MEDICAL_ITEMS_ALL.forEach((item) => {
      if (!meds.includes(item.id)) return;
      if (MRONJ_IDS.includes(item.id)) {
        if (!mronjShown) findings.push(mronjFinding(meds));
        mronjShown = true;
        return;
      }
      if (combined && [...ANTICOAGULANT_IDS, ...ANTIPLATELET_IDS].includes(item.id)) {
        if (!combinedShown) findings.push(COMBINED_ANTITHROMBOTICS);
        combinedShown = true;
        return;
      }
      // Dual antiplatelet therapy: the other drug's advice covers aspirin too.
      if (item.id === "aspirin" && meds.includes("antiplatelet")) return;
      // Both endocarditis groups: the high-risk advice holds. Shown together, one says
      // that prophylaxis is recommended and the other that it is not.
      if (item.id === "ieModerate" && meds.includes("ieHigh")) return;
      const consideration = MEDICAL_CONSIDERATIONS[item.id];
      if (consideration) findings.push({ level: consideration.level, text: medicalAdvice(item.id) });
    });

    /* SDCEP's absolute exceptions. They sit apart from the per-drug advice
       because they override it: in these four situations the therapy is not
       interrupted whatever the bleeding risk of the procedure. */
    if (meds.some((id) => ANTITHROMBOTIC_IDS.includes(id))) {
      findings.push({
        level: "amber",
        text: "Whatever the bleeding risk of the procedure, do not interrupt anticoagulant or antiplatelet therapy for a patient with a mechanical heart valve or a coronary stent, a pulmonary embolism or deep vein thrombosis within the last three months, or anticoagulation for cardioversion. Where any of those applies, consult the prescribing clinician before planning the extraction.",
      });
    }

    if (answers.ageGroup === "26 to 40" || answers.ageGroup === "41 to 50") {
      findings.push({
        level: "amber",
        text: "Patient is aged 26 or over. Surgical difficulty and complication rates rise with age, with an independent predictive effect reported above 35 years, likely reflecting denser bone and more complete root formation. This evidence comes from mandibular series; age was not a significant predictor for maxillary third molars.",
      });
    }

    if (answers.ageGroup === "51+") {
      findings.push({
        level: "amber",
        text: "Patient is aged 51 or over. Older patients are more vulnerable to severe post-operative complications such as pain, swelling and trismus, and often present with denser bone and more complete root formation. Registry data report demanding extractions around eight times more frequent in patients aged 50 to 59 than in the youngest age group.",
      });
    }

    if (answers.smoker === "Yes") {
      findings.push({
        level: "amber",
        text: "The patient is a smoker. This is associated with delayed wound healing and an increased risk of alveolar osteitis (dry socket): pooled data give smokers more than three times the odds, at an incidence of approximately 13% against 4% in non-smokers.",
      });
    }

    if (answers.alcohol === "Yes" && answers.alcoholOver14 === "Yes") {
      findings.push({
        level: "amber",
        text: "Alcohol consumption is recorded as greater than 14 units per week, above the UK Chief Medical Officers' low-risk drinking guideline. Consider the potential impact on bleeding, healing and sedation/anaesthesia planning.",
      });
    }

    /* One of RCS England's five categories of indication, which the tool can
       recognise from answers it already holds. It is a reason the tooth may
       warrant removal, which is a different question from how hard it will be,
       so it is worded to keep the two apart. RCS's category is mandibular. */
    if (
      arch === "lower" &&
      (answers.angulation === ANG_MESIOANGULAR || answers.angulation === ANG_HORIZONTAL) &&
      (answers.depth === DEPTH_A || answers.depth === DEPTH_B) &&
      !answers.reasons.includes("highRisk")
    ) {
      findings.push({
        level: "teal",
        text: "A partially erupted mandibular third molar angulated mesially or horizontally falls within the \u201chigh risk of disease\u201d category in the RCS England parameters of care, where intervention may be needed sooner rather than later. This bears on whether the tooth should be removed, not on how difficult the removal will be.",
      });
    }

    if (answers.rootMorphology === ROOT_CURVED) {
      findings.push({
        level: "amber",
        text: "Curved or dilacerated root morphology increases the likelihood of root fracture during elevation; consider a surgical approach with sectioning.",
      });
    }

    if (answers.depth === DEPTH_C) {
      findings.push({
        level: "amber",
        text: "Deep impaction below the cervical line of the adjacent tooth is associated with greater surgical difficulty.",
      });
    }

    // ---- upper arch: sinus, tuberosity and displacement risks ----
    if (arch === "upper" && answers.sinusProximity === SINUS_CLOSE) {
      findings.push({
        level: "amber",
        text: "The root apices lie close to the maxillary sinus floor. There is a risk of oro-antral communication: elevate in a controlled manner, avoid excessive apical pressure, and check for a communication immediately after removal so it can be closed at the time.",
      });
    }

    if (arch === "upper" && answers.sinusProximity === SINUS_INTO) {
      findings.push({
        level: "clay",
        text: "The roots project into or overlie the antrum. There is a substantial risk of oro-antral communication and of displacing a root into the sinus. Plan for primary closure, avoid apical pressure, and retrieve any displaced fragment rather than leaving it. Bear in mind that panoramic imaging alone does not reliably predict oro-antral communication, so consider CBCT if the surgical plan is uncertain.",
      });
    }

    if (arch === "upper" && answers.depth === DEPTH_C) {
      findings.push({
        level: "amber",
        text: "Deep maxillary impaction increases the risk of fracturing the maxillary tuberosity and of displacing the tooth posteriorly into the infratemporal or pterygopalatine fossa. Support the tuberosity during elevation and avoid uncontrolled distal force.",
      });
    }

    if (arch === "upper" && answers.secondMolarRelation === SM_IMPACTED) {
      findings.push({
        level: "amber",
        text: "The third molar is impacted against the distal root of the second molar. In the only prospective cohort of upper third molar removals this was the one anatomical factor that independently predicted a longer and harder extraction. Expect to need a surgical approach, and protect the second molar during elevation \u2013 a point of application on its distal surface risks damaging it.",
      });
    }

    /* Tuberosity fracture risk, gathered from every answer that bears on it
       rather than from the dedicated question alone: age and root morphology
       are reported risk factors and are already recorded on their own steps. */
    if (arch === "upper") {
      const tuberosityFactors = answers.tuberosityRisk.map((id) =>
        labelFor(TUBEROSITY_RISKS, id).toLowerCase()
      );
      if (answers.rootMorphology === ROOT_CURVED) {
        tuberosityFactors.push("divergent or markedly curved roots");
      }
      if (answers.ageGroup === "41 to 50" || answers.ageGroup === "51+") {
        tuberosityFactors.push("age over 40");
      }
      if (tuberosityFactors.length) {
        findings.push({
          level: "amber",
          text:
            "Risk factors for maxillary tuberosity fracture are present (" +
            tuberosityFactors.join(", ") +
            "). Tuberosity fracture complicated 18.1% of non-surgical upper third molar extractions in the largest series to report it, rising to 25% in patients over 30 and to 30.7% where the roots were divergent or markedly curved. Support the tuberosity with firm finger pressure throughout, apply force buccally under control rather than distally, and consider raising a flap and sectioning in preference to forceps alone. If the tuberosity does fracture, involvement of the palatal wall carries a far higher chance of an oro-antral communication than a buccal or distal fracture.",
        });
      }
    }

    if (arch === "upper" && answers.buccalPalatal === POS_PALATAL) {
      findings.push({
        level: "amber",
        text: "The tooth lies palatally. Access and direct vision are reduced and a palatal approach risks the greater palatine vessels; plan the flap and the point of elevator application accordingly.",
      });
    }

    // ---- lower arch: inferior alveolar nerve ----
    const ianSelected = arch === "lower" ? answers.ianSigns : [];
    const ianCount = ianSelected.length;
    const ianPredictive = ianSelected.filter((id) => RCS_IAN_IDS.includes(id)).length;
    if (ianPredictive >= 2) {
      findings.push({
        level: "amber",
        text: `${ianPredictive === 3 ? "All three" : ianPredictive === 2 ? "Two of the three" : ianPredictive} radiographic signs that RCS England associates with nerve injury are present${
          ianCount > ianPredictive ? `, alongside ${ianCount - ianPredictive} other sign${ianCount - ianPredictive === 1 ? "" : "s"} of a close relationship` : ""
        } (Rood & Shehab criteria). CBCT clarifies the root-canal relationship but has not been shown to reduce the incidence of nerve injury, so it is best reserved for cases where it would change the surgical plan or the decision on coronectomy rather than obtained routinely. Consent should include the increased risk of altered inferior alveolar or lingual nerve sensation.`,
      });
    } else if (ianPredictive === 1) {
      findings.push({
        level: "amber",
        text: "One of the three radiographic signs that RCS England associates with nerve injury is present. Correlate with clinical findings and consider further imaging if the surgical plan is uncertain.",
      });
    } else if (ianCount > 0) {
      findings.push({
        level: "amber",
        text: `${ianCount} radiographic sign${ianCount === 1 ? "" : "s"} of a close relationship between the tooth and the mandibular canal ${ianCount === 1 ? "is" : "are"} recorded, though ${ianCount === 1 ? "it is not" : "none is"} among the three that RCS England associates with nerve injury \u2013 darkening of the root, interruption of the canal's white lines, and diversion of the canal. Correlate with clinical findings, and consent for the risk of altered sensation.`,
      });
    }

    /* Coronectomy is prompted either by a deep impaction with any sign of IAN
       proximity, or by multiple signs at any depth. It appears once: the wording
       names whichever of the two applies, and the multiple-signs finding above
       deliberately no longer raises coronectomy itself. */
    const deepWithSign = ianPredictive >= 1 && answers.depth === DEPTH_C;
    if (deepWithSign || ianPredictive >= 2) {
      /* RCS lists patient-related contraindications to coronectomy. Three of
         them are already recorded on the medical history step, so the tool can
         say which apply instead of recommending the procedure and leaving the
         check to the reader. */
      const coronectomyCautions = [];
      if (meds.includes("diabetes")) coronectomyCautions.push("diabetes");
      if (meds.includes("chemoRadio")) coronectomyCautions.push("chemotherapy or head and neck radiotherapy");
      if (meds.includes("adrenal")) coronectomyCautions.push("long-term corticosteroid therapy");
      /* The tooth-related contraindications, read from the crown state question.
         Where one is present the finding stops recommending the procedure rather
         than recommending it with a footnote, and the efficacy figures are left
         out: the size of a benefit is moot for an operation that should not be
         offered. */
      const toothContra = CROWN_STATE
        .filter((c) => c.coronectomy && answers.crownState.includes(c.id))
        .map((c) => c.noun);
      findings.push({
        level: "amber",
        text: `${
          deepWithSign
            ? "Deep impaction combined with a radiographic sign that RCS England associates with nerve injury is recorded."
            : "Two or more of the radiographic signs that RCS England associates with nerve injury are recorded."
        } ${
          toothContra.length
            ? `Coronectomy would ordinarily be considered here as an alternative to complete extraction, but this record includes ${asList(toothContra)}, ${toothContra.length > 1 ? "which are tooth-related contraindications" : "which is a tooth-related contraindication"} RCS England lists, and complete extraction is likely to be the appropriate option.`
            : `Coronectomy should be considered and discussed with the patient as an alternative to complete extraction, where the crown can be removed without mobilising the roots. Pooled comparative data show an approximately 89% reduction in neurosensory loss relative to complete extraction, with reoperation for root retrieval required in around 1% of cases and retained roots migrating about 2 mm over two years before stabilising.${
                coronectomyCautions.length
                  ? ` Weigh that against the patient-related contraindications RCS lists, of which this record includes ${asList(coronectomyCautions)}.`
                  : ""
              }${
                answers.crownStateUnasked
                  ? " This assessment was recorded before the tool asked about the condition of the crown. A non-vital or carious third molar, a mobile tooth, apical disease, or an associated cyst or tumour are tooth-related contraindications; check them before offering the procedure."
                  : " No tooth-related contraindication to coronectomy was recorded on this assessment."
              }`
        }`,
      });
    }

    /* Separate from the coronectomy check above: this one is about the crown
       surviving an elevator, not about which operation is available. */
    const fragileCrown = CROWN_STATE.filter(
      (c) => c.fragile && answers.crownState.includes(c.id)
    ).map((c) => c.adj);
    if (fragileCrown.length) {
      findings.push({
        level: "amber",
        text:
          "The crown is recorded as " +
          asList(fragileCrown) +
          ". A crown in this condition is liable to fracture under an elevator, turning a planned forceps extraction into a surgical one part-way through. Plan for a flap and sectioning from the outset, and consent for a surgical removal rather than a simple one.",
      });
    }

    if (answers.mouthOpening === "Yes") {
      findings.push({
        level: "amber",
        text: "Restricted mouth opening is recorded. Consider implications for surgical access and the anaesthetic technique, and whether referral for sedation or general anaesthesia is appropriate.",
      });
    }

    if (answers.unreadableAnswers && answers.unreadableAnswers.length) {
      findings.push({
        level: "clay",
        text: `${answers.unreadableAnswers.length} answer${
          answers.unreadableAnswers.length === 1 ? " was" : "s were"
        } recorded by an earlier version of this tool and could not be read, so ${
          answers.unreadableAnswers.length === 1 ? "it has" : "they have"
        } been cleared. Re-enter the affected steps before relying on the score.`,
      });
    }

    /* Lingual nerve risk is determined by technique rather than by the position of
       the tooth, so it is stated here and deliberately kept out of the score. */
    if (arch === "lower") {
      findings.push({
        level: "teal",
        text: "Lingual nerve risk is determined largely by flap design and retraction rather than by the position of the tooth. Lingual retraction carries an approximately fivefold increase in temporary lingual nerve disturbance, and there is insufficient evidence that it reduces permanent injury.",
      });
    }

    /* Root morphology is symmetrical between sides in about 95% of patients, so
       this assessment carries directly to the contralateral tooth when both are
       being considered. Only shown once a root morphology answer exists. */
    if (answers.rootMorphology) {
      findings.push({
        level: "teal",
        text: "Root morphology is symmetrical between the left and right sides in approximately 95% of patients, so the root findings recorded here are a reasonable guide to the contralateral third molar if that is also being considered for removal.",
      });
    }

    if (!findings.length) {
      findings.push({
        level: "teal",
        text: "No additional risk factors were flagged from the responses recorded. Continue to plan surgery according to standard local protocol.",
      });
    }
    // The most serious first. The order within each level is the order above.
    return findings
      .map((f, i) => [f, i])
      .sort(([a, i], [b, j]) => FINDING_ORDER[a.level] - FINDING_ORDER[b.level] || i - j)
      .map(([f]) => f);
  };

  const previousAssessments = history.length > 0 ? (
      <div style={{ marginTop: 34, borderTop: `1px solid ${border}`, paddingTop: 18 }}>
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
          <span style={{ fontFamily: mono, fontSize: 11, letterSpacing: "0.06em", color: inkSoft, textTransform: "uppercase" }}>
            Previous assessments (this browser)
          </span>
          <button
            type="button"
            onClick={() => {
              if (
                window.confirm(
                  `Delete all ${history.length} saved assessment${history.length === 1 ? "" : "s"} from this browser? This cannot be undone.`
                )
              ) {
                clearAllHistory();
              }
            }}
            style={{
              fontFamily: sans,
              fontSize: 13,
              fontWeight: 600,
              color: clay,
              background: "transparent",
              border: "none",
              padding: 0,
              cursor: "pointer",
            }}
          >
            Clear all
          </button>
        </div>
        <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 8 }}>
          {history.map((h) => (
            <div
              key={h.id}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                flexWrap: "wrap",
                background: surface,
                border: `1px solid ${border}`,
                borderRadius: 8,
                padding: "10px 14px",
              }}
            >
              <span style={{ fontFamily: sans, fontSize: 13, color: ink }}>
                {new Date(h.date).toLocaleDateString("en-GB")} · {h.tooth || "–"} ·{" "}
                {h.total != null ? `${h.total}/10 – ${h.category}` : h.category}
              </span>
              <span style={{ display: "flex", gap: 12 }}>
                <button
                  type="button"
                  onClick={() => openHistoryEntry(h)}
                  style={{ fontFamily: sans, fontSize: 13, fontWeight: 600, color: tealDeep, background: "transparent", border: "none", cursor: "pointer", padding: 0 }}
                >
                  View
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm(`Delete the assessment for ${h.tooth || "this tooth"} recorded on ${new Date(h.date).toLocaleDateString("en-GB")}? This cannot be undone.`)) {
                      deleteHistoryEntry(h.id);
                    }
                  }}
                  style={{ fontFamily: sans, fontSize: 13, fontWeight: 600, color: clay, background: "transparent", border: "none", cursor: "pointer", padding: 0 }}
                >
                  Delete
                </button>
              </span>
            </div>
          ))}
        </div>
      </div>
  ) : null;

  /* ---------- cover page ---------- */
  if (showReferences) {
    const shortOf = (id) => (REFERENCES.find((r) => r.id === id) || {}).short || id;
    const para = { fontFamily: sans, fontSize: 14, lineHeight: 1.65, color: inkSoft, margin: "0 0 12px" };
    const heading = { fontFamily: serif, fontSize: 20, color: ink, marginTop: 30, marginBottom: 12 };
    const groups = ["Guidance", "Primary literature"];
    return (
      <Shell width={720}>
        <div>
          <span style={{ fontFamily: mono, fontSize: 12, letterSpacing: "0.08em", color: tealDeep, textTransform: "uppercase" }}>
            Evidence and references
          </span>
          <h2 style={{ fontFamily: serif, fontSize: 28, color: ink, marginTop: 8 }}>
            What this tool is based on
          </h2>

          <p style={para}>
            The surgical difficulty score uses a three-factor structure: angulation, depth, and a
            third factor that differs by arch. That structure is long established, but no difficulty
            index has been shown to predict operative difficulty reliably, and the most rigorously
            validated instrument to date discriminates only modestly. The score is intended as a
            structured prompt to closer assessment rather than as a prediction. It has not been
            validated against surgical outcomes and does not replace clinical judgement.
          </p>

          <h3 style={heading}>Where each statement comes from</h3>
          {EVIDENCE_MAP.map((e) => (
            <div key={e.topic} style={{ marginBottom: 18 }}>
              <div style={{ fontFamily: sans, fontSize: 14, fontWeight: 700, color: ink }}>{e.topic}</div>
              <div style={{ fontFamily: sans, fontSize: 14, lineHeight: 1.6, color: inkSoft, marginTop: 2 }}>
                {e.claim}
              </div>
              <div style={{ fontFamily: mono, fontSize: 12, color: teal, marginTop: 4 }}>
                {e.refs.map(shortOf).join("  \u00b7  ")}
              </div>
            </div>
          ))}

          {groups.map((g) => (
            <div key={g}>
              <h3 style={heading}>{g}</h3>
              {REFERENCES.filter((r) => r.group === g).map((r) => (
                <p key={r.id} style={para}>{r.text}</p>
              ))}
            </div>
          ))}

          <p style={{ ...para, marginTop: 26 }}>
            UK guidance last checked {CHECKED}. Research papers last reviewed August 2026. Tool last updated {UPDATED}.
          </p>

          <div style={{ marginTop: 24 }}>
            <button type="button" onClick={() => setShowReferences(false)} style={restartBtnStyle}>
              <ArrowLeft size={15} /> Back
            </button>
          </div>
        </div>
      </Shell>
    );
  }

  // Also covers a finished or halted assessment restored from storage: it is
  // offered through Resume rather than reopened on the previous patient.
  if (!started) {
    return (
      <Shell hideTitle>
        <div>
          <h1 style={{ fontFamily: serif, fontSize: 30, lineHeight: 1.25, color: ink, margin: "8px 0 0" }}>
            Third Molar Assessment
          </h1>

          <p style={{ fontFamily: sans, fontSize: 15.5, lineHeight: 1.65, color: inkSoft, marginTop: 18 }}>
            Assesses an upper or lower third molar being considered for extraction, and gives the
            expected surgical difficulty, any medical or management issues, and the level of clinician
            suited to the case.
          </p>

          {savedHasProgress(saved) && (
            <div
              className="tma-noprint"
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
                flexWrap: "wrap",
                background: "#EDF3FC",
                border: `1px solid ${tealDeep}`,
                borderRadius: 8,
                padding: "12px 16px",
                marginTop: 22,
              }}
            >
              <span style={{ fontFamily: sans, fontSize: 14, color: ink }}>
                {halted
                  ? "A halted assessment was found on this device."
                  : finished
                  ? "A completed assessment was found on this device."
                  : "An unfinished assessment was found on this device."}
              </span>
              <button
                type="button"
                onClick={() => {
                  setStarted(true);
                  setShowRestoredNote(false);
                }}
                style={{
                  fontFamily: sans,
                  fontSize: 14,
                  fontWeight: 600,
                  color: surface,
                  background: tealDeep,
                  border: "none",
                  borderRadius: 8,
                  padding: "9px 18px",
                  cursor: "pointer",
                }}
              >
                Resume
              </button>
            </div>
          )}

          {/* The first question, on the first screen (24 December 2026): a tooth is
              one tap from opening the page, where it used to be three. With saved
              progress present, Resume above is the way back into it, so this is
              unambiguously the fresh start. */}
          <h2 style={{ fontFamily: serif, fontSize: 20, color: ink, lineHeight: 1.35, margin: "28px 0 0" }}>
            {savedHasProgress(saved) ? "Start a new assessment: which third molar?" : "Which third molar is being assessed?"}
          </h2>
          <ToothPicker value={null} onChange={(tooth) => restart(tooth)} />

          <div style={{ marginTop: 18 }}>
            <button
              type="button"
              onClick={() => setShowReferences(true)}
              style={{ fontFamily: sans, fontSize: 13.5, fontWeight: 600, color: tealDeep, background: "transparent", border: "none", padding: "12px 0", margin: "-12px 0", cursor: "pointer" }}
            >
              Evidence and references
            </button>
          </div>

          <p style={{ fontFamily: sans, fontSize: 12.5, color: inkSoft, lineHeight: 1.6, marginTop: 30 }}>
            This is a chairside decision-support tool. It is not designed to replace clinical
            judgement, a full history and examination, or the consent process.
          </p>
          {previousAssessments}
        </div>
      </Shell>
    );
  }

  /* ---------- halted screen ---------- */
  if (halted) {
    return (
      <Shell>
        <div
          style={{
            background: surface,
            border: `1.5px solid ${clay}`,
            borderRadius: 12,
            padding: "34px 30px",
            margin: "36px 0 60px",
          }}
        >
          <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <AlertTriangle size={22} color={clay} />
            <span style={{ fontFamily: mono, fontSize: 12, letterSpacing: "0.08em", color: clay, textTransform: "uppercase" }}>
              Assessment halted
            </span>
          </div>
          <h2 style={{ fontFamily: serif, fontSize: 24, color: ink, marginTop: 14 }}>
            Extraction not currently justified
          </h2>
          <p style={{ fontFamily: sans, fontSize: 15, color: inkSoft, lineHeight: 1.6, marginTop: 10 }}>
            No clear reason for extraction has been recorded. In line with RCS England and NICE
            guidance, extraction should not proceed on this basis. Do not continue with the assessment
            unless the reason is reviewed.
          </p>
          <div style={{ display: "flex", gap: "0 12px", flexWrap: "wrap" }}>
            <button type="button" onClick={() => setHalted(false)} style={restartBtnStyle}>
              <ArrowLeft size={15} /> Back to the reasons
            </button>
            <button type="button" onClick={() => restart()} style={restartBtnStyle}>
              <RotateCcw size={15} /> Start again
            </button>
          </div>
        </div>
      </Shell>
    );
  }

  /* ---------- summary screen ---------- */
  if (finished) {
    const findings = buildSummary();
    const score = computeSurgicalDifficultyScore();
    const referralFloor = score ? null : getReferralFloor();
    const colorFor = { clay, amber, teal };
    const responseRows = [
      ["Tooth assessed", answers.tooth, "tooth"],
      ["Reason for extraction", reasonText(answers), "justification"],
      ["Radiograph available", answers.radiograph, "radiograph"],
      ["Age group", answers.ageGroup, "ageGroup"],
      [
        "Relevant medical history",
        answers.medicalHistory === "Yes"
          ? answers.medicalItems.length
            ? answers.medicalItems.map((id) => labelFor(MEDICAL_ITEMS_ALL, id)).join("; ")
            : "Yes (none specified)"
          : answers.medicalHistory,
        "medicalHistory",
      ],
      ["Smoker", answers.smoker, "socialHistory"],
      [
        "Alcohol consumption",
        answers.alcohol === "Yes"
          ? answers.alcoholOver14 === "Yes"
            ? "Yes, more than 14 units per week"
            : answers.alcoholOver14 === "No"
              ? "Yes, 14 units per week or fewer"
              : "Yes"
          : answers.alcohol,
        "socialHistory",
      ],
      [
        "Condition of the crown",
        answers.crownState.length
          ? answers.crownState.map((id) => labelFor(CROWN_STATE, id)).join("; ")
          : answers.crownStateUnasked
          ? "Not asked (recorded before this question existed)"
          : "None recorded",
        "crownState",
      ],
      ["Root morphology", answers.radiograph === "No" ? "Not assessed (no radiograph)" : optionLabel("rootMorphology", answers.rootMorphology), "rootMorphology"],
      ["Angulation of impaction", answers.radiograph === "No" ? "Not assessed (no radiograph)" : optionLabel("angulation", answers.angulation), "angulation"],
      [arch === "upper" ? "Depth of impaction" : "Depth of impaction (Pell & Gregory)",
        answers.radiograph === "No" ? "Not assessed (no radiograph)" : optionLabel("depth", answers.depth), "depth"],
      ...(arch === "upper"
        ? [
            ["Relationship to the second molar", answers.radiograph === "No" ? "Not assessed (no radiograph)" : optionLabel("secondMolarRelation", answers.secondMolarRelation), "secondMolarRelation"],
            ["Sinus proximity", answers.radiograph === "No" ? "Not assessed (no radiograph)" : optionLabel("sinusProximity", answers.sinusProximity), "sinusProximity"],
            ["Buccal / palatal position", answers.radiograph === "No" ? "Not assessed (no radiograph)" : optionLabel("buccalPalatal", answers.buccalPalatal), "buccalPalatal"],
            [
              "Tuberosity risk factors",
              answers.radiograph === "No"
                ? "Not assessed (no radiograph)"
                : answers.tuberosityRisk.length
                  ? answers.tuberosityRisk.map((id) => labelFor(TUBEROSITY_RISKS, id)).join("; ")
                  : "None recorded",
        "tuberosityRisk",
            ],
          ]
        : [
            ["Available space (Pell & Gregory Class)", answers.radiograph === "No" ? "Not assessed (no radiograph)" : optionLabel("spaceAvailable", answers.spaceAvailable), "spaceAvailable"],
          ]),
      ...(arch === "upper"
        ? []
        : [
            [
              "IAN proximity signs",
              answers.radiograph === "No"
                ? "Not assessed (no radiograph)"
                : answers.ianSigns.length
                  ? answers.ianSigns.map((id) => labelFor(IAN_SIGNS, id)).join("; ")
                  : "None recorded",
        "ianSigns",
            ],
          ]),
      ["Restricted mouth opening", answers.mouthOpening, "mouthOpening"],
    ];
    const downloadPdf = async () => {
      try {
        const { buildAndDownloadPdf } = await loadPdfMaker();
        await buildAndDownloadPdf(score, findings, responseRows, answers.radiographImage, answers.assessor, assessedOn || completedOn, {
          noRadiograph: answers.radiograph === "No",
          incomplete: incompleteScoreText(),
          floor: referralFloor,
        }, `Tool updated ${UPDATED}. Guidance last checked ${CHECKED}.`);
      } catch (e) {
        alert("Sorry \u2013 the PDF could not be generated. Please try again, or use the Print summary option instead.");
      }
    };
    const copyNotes = async () => {
      const done = await copyText(notesText({
        answers, rows: responseRows, findings, score, floor: referralFloor, incomplete: incompleteScoreText(),
        date: assessedOn || completedOn || Date.now(),
      }));
      setCopied(done ? "Copied. Paste it into the notes." : "Copy failed. Download the PDF instead.");
    };
    const referralBase = referralText({ answers, score });
    const toggleReferral = () => {
      setCopied("");
      if (!referral) setReferral(startReferral(referralBase));
      setReferralOpen((o) => !o);
    };
    return (
      <Shell width={680}>
        <div>
          {restoredBanner}
          <span style={{ fontFamily: mono, fontSize: 12, letterSpacing: "0.08em", color: tealDeep, textTransform: "uppercase" }}>
            Assessment summary
          </span>
          <h2 style={{ fontFamily: serif, fontSize: 28, color: ink, marginTop: 8 }}>
            Third molar surgical risk profile
          </h2>
          {/* The two things done with a summary, at the top (23 Dec 2026); they
              used to sit three screens down, at the very end. */}
          <div className="tma-noprint" style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 16 }}>
            <button type="button" onClick={downloadPdf} style={{ ...restartBtnStyle, marginTop: 0, color: "#fff", background: tealDeep }}>
              <Download size={15} /> Download PDF
            </button>
            <button type="button" onClick={() => window.print()} style={{ ...restartBtnStyle, marginTop: 0 }}>
              <Printer size={15} /> Print
            </button>
            <button type="button" onClick={copyNotes} style={{ ...restartBtnStyle, marginTop: 0 }}>
              Copy for the notes
            </button>
            <button type="button" aria-expanded={referralOpen} onClick={toggleReferral} style={{ ...restartBtnStyle, marginTop: 0 }}>
              {referralOpen ? "Close the referral" : "Write a referral"}
            </button>
          </div>
          <p className="tma-noprint" role="status" style={{ fontFamily: sans, fontSize: 13.5, color: "#1D6B45", margin: copied ? "10px 0 0" : 0 }}>{copied}</p>
          {referralOpen && referral && <ReferralPanel base={referralBase} value={referral} onChange={setReferral} />}
          <div className="tma-noprint" style={{ display: "flex", alignItems: "center", gap: "8px 10px", flexWrap: "wrap", marginTop: 14 }}>
            <span className="tma-next-label" style={{ fontFamily: sans, fontSize: 14, color: inkSoft }}>Another tooth, same patient:</span>
            {TEETH.filter((tooth) => tooth !== answers.tooth).map((tooth) => (
              <button
                key={tooth}
                type="button"
                aria-label={`Assess ${tooth} for the same patient`}
                onClick={() => nextTooth(tooth)}
                style={{ fontFamily: sans, fontSize: 14, fontWeight: 700, color: tealDeep, background: surface, border: `1.5px solid ${border}`, borderRadius: 8, padding: "9px 16px", minWidth: 52, cursor: "pointer" }}
              >
                {tooth.slice(0, 2)}
              </button>
            ))}
          </div>
          {assessedOn && (
            <div style={{ fontFamily: sans, fontSize: 13, color: inkSoft, marginTop: 6 }}>
              Previously recorded assessment – {new Date(assessedOn).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}
            </div>
          )}
          {/* "Assessed by" below is hidden in print, so the printed summary carries it here. */}
          <div className="tma-printonly" style={{ fontFamily: sans, fontSize: 13, color: inkSoft, marginTop: 6 }}>
            {answers.assessor && answers.assessor.trim() ? `Assessed by: ${answers.assessor.trim()} \u00b7 ` : ""}Date:{" "}
            {new Date(assessedOn || completedOn || Date.now()).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}
          </div>

          {!score && (
            <div
              style={{
                marginTop: 22,
                background: surface,
                border: `1.5px solid ${amber}`,
                borderRadius: 12,
                padding: "20px 24px",
              }}
            >
              <span style={{ fontFamily: mono, fontSize: 11, letterSpacing: "0.06em", color: amber, textTransform: "uppercase" }}>
                Provisional assessment
              </span>
              <p style={{ fontFamily: sans, fontSize: 14, color: ink, lineHeight: 1.6, marginTop: 8, marginBottom: 0 }}>
                {answers.radiograph === "No"
                  ? "No radiograph was available, so the radiographic steps were not completed and a surgical difficulty score could not be calculated. Obtain a periapical (PA) or orthopantomogram (OPG/OPT) and repeat the assessment before surgical planning."
                  : `${incompleteScoreText()}. A surgical difficulty score could not be calculated.`}
              </p>
              {referralFloor && (
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    flexWrap: "wrap",
                    marginTop: 14,
                    paddingTop: 14,
                    borderTop: `1px solid ${border}`,
                  }}
                >
                  <span style={{ fontFamily: mono, fontSize: 11, letterSpacing: "0.06em", color: inkSoft, textTransform: "uppercase" }}>
                    Suggested provider (minimum)
                  </span>
                  <span style={{ fontFamily: sans, fontSize: 14, fontWeight: 700, color: ink }}>
                    {referralFloor.text}
                  </span>
                </div>
              )}
              {referralFloor && (
                <p style={{ fontFamily: sans, fontSize: 12, color: clay, lineHeight: 1.55, marginTop: 8, marginBottom: 0 }}>
                  Minimum set by the factors recorded, as no surgical difficulty score could be calculated: {referralFloor.reasons.join("; ")}.
                </p>
              )}
            </div>
          )}

          {score && (
            <div
              style={{
                marginTop: 22,
                background: surface,
                border: `1.5px solid ${colorFor[score.level]}`,
                borderRadius: 12,
                padding: "20px 22px",
              }}
            >
              <span style={{ fontFamily: mono, fontSize: 11, letterSpacing: "0.06em", color: inkSoft, textTransform: "uppercase" }}>
                Surgical Difficulty Score
              </span>
              <div style={{ display: "flex", alignItems: "baseline", gap: 12, marginTop: 8 }}>
                <span style={{ fontFamily: serif, fontSize: 40, color: ink, fontWeight: 600 }}>{score.total}</span>
                <span style={{ fontFamily: sans, fontSize: 15, color: colorFor[score.level], fontWeight: 700 }}>
                  {score.category}
                </span>
                <span style={{ fontFamily: mono, fontSize: 11, color: inkSoft }}>/ 10</span>
              </div>
              <div style={{ display: "flex", gap: 18, marginTop: 12, flexWrap: "wrap" }}>
                <span style={{ fontFamily: sans, fontSize: 12.5, color: inkSoft }}>
                  Angulation: <strong style={{ color: ink }}>{score.angulationPoints}</strong>
                </span>
                <span style={{ fontFamily: sans, fontSize: 12.5, color: inkSoft }}>
                  Depth: <strong style={{ color: ink }}>{score.depthPoints}</strong>
                </span>
                <span style={{ fontFamily: sans, fontSize: 12.5, color: inkSoft }}>
                  {score.thirdFactorLabel}: <strong style={{ color: ink }}>{score.spacePoints}</strong>
                </span>
              </div>
              <p style={{ fontFamily: sans, fontSize: 12, color: inkSoft, lineHeight: 1.55, marginTop: 12 }}>
                {`Scores of 3\u2013${bands().minimal} indicate minimal difficulty, ${bands().minimal + 1}\u2013${bands().moderate} moderate difficulty, and ${bands().moderate + 1}\u201310 high difficulty.`}
                {arch === "upper"
                  ? " The maxillary bands sit one point above the mandibular ones, because upper third molars are in general the easier extraction."
                  : ""}
                {" This score reflects anticipated surgical difficulty only; the additional factors below ("}
                {arch === "upper" ? "root morphology, sinus proximity, position, tuberosity risk factors" : "root morphology, IAN proximity"}
                {", mouth opening, patient age, medical history) can further modify overall risk and complexity."}
              </p>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  marginTop: 14,
                  paddingTop: 14,
                  borderTop: `1px solid ${border}`,
                }}
              >
                <span style={{ fontFamily: mono, fontSize: 11, letterSpacing: "0.06em", color: inkSoft, textTransform: "uppercase" }}>
                  Suggested provider
                </span>
                <span style={{ fontFamily: sans, fontSize: 14, fontWeight: 700, color: ink }}>
                  {score.referral}
                </span>
              </div>
              {score.referralEscalated && (
                <p style={{ fontFamily: sans, fontSize: 12, color: clay, lineHeight: 1.55, marginTop: 8 }}>
                  Escalated above the surgical difficulty score due to: {score.referralFloorReasons.join("; ")}.
                </p>
              )}
              {score.referralConsult && (
                <p style={{ fontFamily: sans, fontSize: 12, color: amber, lineHeight: 1.55, marginTop: 8 }}>
                  {score.referralConsult}
                </p>
              )}
            </div>
          )}

          <div style={{ display: "flex", flexDirection: "column", gap: 12, marginTop: 20 }}>
            {findings.map((f, i) => (
              <div
                key={i}
                style={{
                  display: "flex",
                  gap: 12,
                  background: FINDING[f.level].fill,
                  border: `1.5px solid ${FINDING[f.level].line}`,
                  borderLeft: `4px solid ${FINDING[f.level].edge}`,
                  borderRadius: 8,
                  padding: "16px 18px",
                }}
              >
                <p style={{ fontFamily: sans, fontSize: 14.5, color: ink, lineHeight: 1.6, margin: 0 }}>
                  {f.text}
                </p>
              </div>
            ))}
          </div>

          {answers.radiographImage && (
            <div style={{ marginTop: 24 }}>
              <span style={{ fontFamily: mono, fontSize: 11, letterSpacing: "0.06em", color: inkSoft, textTransform: "uppercase" }}>
                Attached radiograph
              </span>
              <div style={{ marginTop: 10 }}>
                <img
                  src={answers.radiographImage}
                  alt="Uploaded radiograph"
                  style={{
                    maxWidth: "100%",
                    maxHeight: 320,
                    borderRadius: 10,
                    border: `1px solid ${border}`,
                    background: "#000",
                    objectFit: "contain",
                    display: "block",
                  }}
                />
              </div>
              <button
                type="button"
                className="tma-noprint"
                onClick={() => set("radiographImage", null)}
                style={{ fontFamily: sans, fontSize: 13, fontWeight: 600, color: clay, background: "transparent", border: "none", cursor: "pointer", padding: "8px 0 0" }}
              >
                Remove image
              </button>
            </div>
          )}
          <div style={{ marginTop: 30, borderTop: `1px solid ${border}`, paddingTop: 18 }}>
            <span style={{ fontFamily: mono, fontSize: 11, letterSpacing: "0.06em", color: inkSoft, textTransform: "uppercase" }}>
              Recorded responses
            </span>
            <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 6 }}>
              {responseRows.map(([label, value, key]) => (
                <Row
                  key={label}
                  label={label}
                  value={value}
                  onChange={stepIsActive(answers, STEPS.findIndex((st) => st.key === key)) ? () => change(key) : null}
                />
              ))}
            </div>
          </div>

          <p style={{ fontFamily: sans, fontSize: 12.5, color: inkSoft, lineHeight: 1.6, marginTop: 26 }}>
            This is a chairside decision-support tool. It is not designed to replace clinical
            judgement, a full history and examination, or the consent process.
          </p>

          <div className="tma-noprint" style={{ marginBottom: 20 }}>
            <label
              style={{
                fontFamily: mono,
                fontSize: 11,
                letterSpacing: "0.06em",
                color: inkSoft,
                textTransform: "uppercase",
                display: "block",
                marginBottom: 8,
              }}
            >
              Assessed by (included in the PDF)
            </label>
            <input
              type="text"
              value={answers.assessor}
              onChange={(e) => {
                set("assessor", e.target.value);
                saveAssessor(e.target.value);
              }}
              placeholder="Clinician name (optional)"
              style={{
                fontFamily: sans,
                fontSize: 16 /* under 16 an iPhone zooms the page in when it is tapped */,
                color: ink,
                border: `1px solid ${border}`,
                borderRadius: 8,
                padding: "10px 14px",
                width: "100%",
                maxWidth: 340,
                boxSizing: "border-box",
                background: surface,
              }}
            />
            {!answers.radiographImage && answers.radiograph === "Yes" && (
              <RadiographUpload onChange={(v) => set("radiographImage", v)} />
            )}
          </div>

          <div className="tma-noprint" style={{ display: "flex", gap: 12, flexWrap: "wrap", marginTop: 26 }}>
            <button
              onClick={() => {
                setFinished(false);
                setOpenedFromHistory(false);
                // editing a past assessment makes it a live one, so it must not keep the old date
                setAssessedOn(null);
                setCompletedOn(null);
              }}
              style={endBtnStyle}
            >
              <ArrowLeft size={15} /> Back to questions
            </button>
            <button onClick={() => restart()} style={endBtnStyle}>
              <RotateCcw size={15} /> Start new assessment
            </button>
            <button
              onClick={downloadPdf}
              style={endBtnStyle}
            >
              <Download size={15} /> Download PDF summary
            </button>
            <button onClick={() => window.print()} style={endBtnStyle}>
              <Printer size={15} /> Print summary
            </button>
            {!referralOpen && (
              <button
                type="button"
                onClick={() => {
                  toggleReferral();
                  // It opens at the top of the summary, by the buttons that do the same
                  setTimeout(() => { const el = document.querySelector(".tma-referral"); if (el) el.scrollIntoView({ block: "start" }); }, 0);
                }}
                style={endBtnStyle}
              >
                Write a referral
              </button>
            )}
            <button type="button" onClick={() => setShowReferences(true)} style={endBtnStyle}>
              Evidence and references
            </button>
          </div>
        </div>
      </Shell>
    );
  }

  /* ---------- question screen ---------- */
  const current = STEPS[step];
  const shownSteps = STEPS.map((s, i) => i).filter((i) => !stepOtherArch(i));
  /* The answer just given. Without a Continue to press, this is where a slip of
     the finger is noticed, with Back at the foot of the screen to put it right.
     Steps passed over for a further tooth were not just answered, so not those. */
  let before = step - 1;
  while (before >= 0 && (stepSkipped(before) || (carried && PATIENT_STEPS.includes(STEPS[before].key)))) before -= 1;
  const recorded = !editing && before >= 0 && isAnswered(answers, STEPS[before].key) ? shortAnswer(answers, STEPS[before].key) : null;

  return (
    <Shell wide compact>
      {restoredBanner}
      <div style={{ display: "flex", gap: 40, flexWrap: "wrap" }}>
        {/* rail */}
        <div className="tma-rail" style={{ width: 210, flexShrink: 0 }}>
          {STEPS.map((s, i) => [s, i])
            .filter(([, i]) => !stepOtherArch(i))
            .map(([s, i], n) => (
            <div key={s.key} style={{ display: "flex", gap: 10, marginBottom: 20, opacity: stepSkipped(i) ? 0.25 : i > step ? 0.4 : 1 }}>
              <div
                style={{
                  fontFamily: mono,
                  fontSize: 12,
                  width: 22,
                  height: 22,
                  borderRadius: 5,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                  background: i === step ? tealDeep : i < step ? "#DCE6F5" : "transparent",
                  color: i === step ? "#fff" : i < step ? tealDeep : inkSoft,
                  border: i === step || i < step ? "none" : `1px solid ${border}`,
                }}
              >
                {n + 1}
              </div>
              <div className="tma-rail-label">
                <div style={{ fontFamily: sans, fontSize: 13, fontWeight: i === step ? 700 : 500, color: ink, textDecoration: stepSkipped(i) ? "line-through" : "none" }}>
                  {s.label}
                </div>
                {s.tag && (
                  <div style={{ fontFamily: mono, fontSize: 10, color: inkSoft, marginTop: 2 }}>{s.tag}</div>
                )}
              </div>
            </div>
          ))}
        </div>

        {/* question */}
        <div style={{ flex: 1, minWidth: 0, maxWidth: 520 }}>
          {/* On a phone the rail gives way to a step count and a thin bar (23 Dec 2026). */}
          <div className="tma-progress" style={{ marginBottom: 18 }}>
            <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 14 }}>
              <span className="tma-step-count" style={{ fontFamily: mono, fontSize: 11.5, letterSpacing: "0.07em", color: inkSoft, textTransform: "uppercase", whiteSpace: "nowrap" }}>
                Step {shownSteps.indexOf(step) + 1} of {shownSteps.length}
              </span>
              <span className="tma-recorded" role="status" style={{ fontFamily: sans, fontSize: 13, lineHeight: 1.4, color: inkSoft, minWidth: 0 }}>
                {recorded && (
                  <>
                    {recorded[0]}: <strong style={{ color: ink, fontWeight: 600 }}>{recorded[1]}</strong>
                    {recorded[2] && (
                      <>
                        {", "}{recorded[2].toLowerCase()}: <strong style={{ color: ink, fontWeight: 600 }}>{recorded[3]}</strong>
                      </>
                    )}
                  </>
                )}
              </span>
            </div>
            <div className="tma-step-bar" aria-hidden="true" style={{ gap: 3, marginTop: 8 }}>
              {shownSteps.map((i) => (
                <span
                  key={i}
                  style={{
                    flex: 1,
                    height: 5,
                    borderRadius: 999,
                    background: i === step ? tealDeep : i < step ? "#C9D6EC" : "#E2E8F2",
                    opacity: stepSkipped(i) ? 0.4 : 1,
                  }}
                />
              ))}
            </div>
          </div>
          {carried && !editing && (current.key === "justification" || current.key === "crownState") && (
            <p className="tma-carried" style={{ fontFamily: sans, fontSize: 13, lineHeight: 1.5, color: ink, background: "#EDF3FC", border: `1px solid ${border}`, borderRadius: 8, padding: "10px 14px", margin: "0 0 4px" }}>
              Same patient as the last tooth, so age, medical history, smoking, alcohol and mouth opening have been carried over.
              {current.key === "crownState" && (
                <>
                  {" "}
                  <button
                    type="button"
                    onClick={() => {
                      setCarried(false);
                      setStep(STEPS.findIndex((st) => st.key === "ageGroup"));
                    }}
                    style={{ fontFamily: sans, fontSize: 13, fontWeight: 600, color: tealDeep, background: "transparent", border: "none", padding: 0, textDecoration: "underline", cursor: "pointer" }}
                  >
                    Check them
                  </button>
                </>
              )}
            </p>
          )}
          {current.tag && <Tag>{current.tag}</Tag>}
          {/* Keyed by step, so the next question gets buttons of its own. Without it
              the browser reused the one just pressed, and it faded from "chosen"
              under a question nobody had answered. */}
          <QuestionBody
            key={current.key}
            current={current}
            answers={answers}
            choose={choose}
            toggleInList={toggleInList}
            toggleReason={toggleReason}
            noReason={noReason}
            YesNo={YesNo}
            SingleSelect={SingleSelect}
            MultiSelect={MultiSelect}
          />
          <NavBar
            onBack={goBack}
            onNext={goNext}
            canGoBack={step !== 0 && !editing}
            hidden={hiddenChecks}
            canGoNext={isAnswered(answers, current.key)}
            label={
              CHECKLISTS.includes(current.key) && !answers[current.key].length
                ? "None of these"
                : editing
                  ? "Back to summary"
                  : stepAfter(answers, step) >= STEPS.length && firstGap(answers) === -1
                    ? "View summary"
                    : "Continue"
            }
          />
          {current.key === "tooth" && previousAssessments}
        </div>
      </div>
    </Shell>
  );
}

/* On the summary since 24 December 2026: the image is only ever used there and in
   the PDF, and asking for it part-way through held up every assessment. */
function RadiographUpload({ onChange }) {
  const [uploadError, setUploadError] = useState(null);

  const handleFile = (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    setUploadError(null);
    const fail = () =>
      setUploadError(
        "That image could not be read. Some phone formats (such as HEIC) are not supported by the browser. Try saving or exporting the image as JPEG or PNG first."
      );
    const reader = new FileReader();
    reader.onerror = fail;
    reader.onload = () => {
      const img = new Image();
      img.onerror = fail;
      img.onload = () => {
        const maxDim = 1600;
        let width = img.width;
        let height = img.height;
        if (width > maxDim || height > maxDim) {
          const scale = maxDim / Math.max(width, height);
          width = Math.round(width * scale);
          height = Math.round(height * scale);
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, width, height);
        const isJpeg = file.type === "image/jpeg" || file.type === "image/jpg";
        try {
          onChange(isJpeg ? canvas.toDataURL("image/jpeg", 0.9) : canvas.toDataURL("image/png"));
        } catch (err) {
          fail();
        }
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  };

  return (
    <div style={{ marginTop: 16 }}>
      <p style={{ ...helperStyle, marginBottom: 8 }}>
        Optional: attach the OPT or radiograph image for reference. It stays in this browser and
        is included in the PDF summary. It is not analysed or interpreted by this tool.
      </p>
      <label
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 8,
          fontFamily: sans,
          fontSize: 13.5,
          fontWeight: 600,
          color: tealDeep,
          border: `1.5px solid ${tealDeep}`,
          borderRadius: 8,
          padding: "10px 16px",
          cursor: "pointer",
        }}
      >
        <Upload size={15} />
        Upload radiograph image
        <input type="file" accept="image/*" onChange={handleFile} style={{ display: "none" }} />
      </label>
      {uploadError && (
        <p style={{ fontFamily: sans, fontSize: 13, color: clay, lineHeight: 1.5, marginTop: 10 }}>
          {uploadError}
        </p>
      )}
    </div>
  );
}

/* A recorded-response row. The label must not wrap: when it did, the printed
   table interleaved it with the value column and the record read "Relevant
   medical | Haemophilia... | history" down the page, or "Chronic factors
   periapical infection" (29 November 2026). Long values wrap on their own side
   instead. */
function Row({ label, value, onChange }) {
  return (
    <div className="tma-row" style={{ display: "flex", justifyContent: "space-between", gap: 16, fontFamily: sans, fontSize: 13.5, alignItems: "baseline" }}>
      <span className="tma-row-label" style={{ color: inkSoft, flex: "0 0 auto", whiteSpace: "nowrap" }}>{label}</span>
      <span className="tma-row-value" style={{ color: ink, fontWeight: 600, textAlign: "right", flex: "1 1 auto", minWidth: 0 }}>{value || "–"}</span>
      {/* Straight to the question and back, instead of stepping back through
          every screen in between (24 December 2026). */}
      <span className="tma-noprint" style={{ flex: "0 0 48px", textAlign: "right" }}>
        {onChange && (
          <button
            type="button"
            className="tma-change"
            aria-label={`Change: ${label}`}
            onClick={onChange}
            style={{ fontFamily: sans, fontSize: 13, fontWeight: 600, color: teal, background: "transparent", border: "none", padding: "6px 0", margin: "-6px 0", cursor: "pointer" }}
          >
            Change
          </button>
        )}
      </span>
    </div>
  );
}

function QuestionBody({ current, answers, choose, toggleInList, toggleReason, noReason, YesNo, SingleSelect, MultiSelect }) {
  const arch = archOfTooth(answers.tooth);
  switch (current.key) {
    case "tooth":
      return (
        <>
          <h2 style={qStyle}>Which third molar is being assessed?</h2>
          <p style={helperStyle}>
            FDI notation. Complete one assessment per tooth. The questions and scoring adapt to the
            arch you select.
          </p>
          <ToothPicker value={answers.tooth} onChange={(v) => choose("tooth", v)} />
        </>
      );

    case "ageGroup":
      return (
        <>
          <h2 style={qStyle}>What is the patient's age group?</h2>
          <SingleSelect
            options={["18 to 25", "26 to 40", "41 to 50", "51+"]}
            value={answers.ageGroup}
            onChange={(v) => choose("ageGroup", v)}
          />
        </>
      );

    case "justification":
      return (
        <>
          <h2 style={qStyle}>Why is this tooth being considered for extraction?</h2>
          <p style={helperStyle}>
            Select every reason that applies. Without a clear reason, extraction should not go ahead.
          </p>
          {REASON_GROUPS.map((g) => (
            <div key={g.head} role="group" aria-label={g.head}>
              <p style={{ ...helperStyle, marginTop: 20, marginBottom: -12, fontWeight: 600, color: ink }}>{g.head}</p>
              <MultiSelect items={g.items} values={answers.reasons} onToggle={toggleReason} />
            </div>
          ))}
          <p style={{ ...helperStyle, marginTop: 24, marginBottom: 0, fontWeight: 600, color: ink }}>If none of these applies</p>
          <button
            type="button"
            aria-pressed={answers.justification === "No"}
            onClick={noReason}
            style={{
              fontFamily: sans, fontSize: 15, fontWeight: 600, textAlign: "left", width: "100%",
              padding: "13px 16px", marginTop: 10, borderRadius: 8, cursor: "pointer",
              border: `1.5px solid ${answers.justification === "No" ? clay : border}`,
              background: answers.justification === "No" ? FINDING.clay.fill : surface,
              color: ink,
            }}
          >
            No clear reason for extraction
          </button>
          {/* This line named a document that does not exist - "The Management of
              Patients with Third Molar Teeth, April 2021", which appears to have
              come from the PDF's filename - and duplicated, under that invented
              title, a document already in the references list. */}
          <p style={{ fontFamily: sans, fontSize: 12, color: inkSoft, lineHeight: 1.55, marginTop: 18, marginBottom: 0 }}>
            Source: Royal College of Surgeons of England, Faculty of Dental Surgery. Parameters of care
            for patients undergoing mandibular third molar surgery, 2020 (edited May 2021), and NICE
            technology appraisal TA1.
          </p>
        </>
      );

    case "radiograph":
      return (
        <>
          <h2 style={qStyle}>Do you have a radiograph available for assessment?</h2>
          <p style={helperStyle}>
            If no radiograph is available, obtain a periapical (PA) or an orthopantomogram (OPG/OPT) to
            assess {radiographShows(arch)} before proceeding.
          </p>
          <YesNo value={answers.radiograph} onChange={(v) => choose("radiograph", v)} />
          {answers.radiograph === "No" && (
            <Advisory>
              Consider taking a PA or OPT radiograph to assess {radiographShows(arch)} before
              extraction proceeds.
            </Advisory>
          )}
        </>
      );

    case "medicalHistory":
      return (
        <>
          <h2 style={qStyle}>Are there any medical conditions or medications that need to be taken into account?</h2>
          <YesNo value={answers.medicalHistory} onChange={(v) => choose("medicalHistory", v)} />
          {answers.medicalHistory === "Yes" && (
            <>
              <p style={{ ...helperStyle, marginTop: 20, fontWeight: 600, color: ink }}>
                Please select all that apply:
              </p>
              <MultiSelect items={MEDICAL_ITEMS} values={answers.medicalItems} onToggle={(id) => toggleInList("medicalItems", id)} />
            </>
          )}
        </>
      );

    case "socialHistory":
      return (
        <>
          <h2 style={qStyle}>Smoking and alcohol history</h2>
          <p style={helperStyle}>
            Both are relevant to healing, bleeding risk and post-operative complications.
          </p>

          <p style={{ ...helperStyle, marginTop: 20, fontWeight: 600, color: ink }}>
            Is the patient a smoker?
          </p>
          <YesNo value={answers.smoker} onChange={(v) => choose("smoker", v)} />

          <p style={{ ...helperStyle, marginTop: 24, fontWeight: 600, color: ink }}>
            Does the patient consume alcohol?
          </p>
          <YesNo value={answers.alcohol} onChange={(v) => choose("alcohol", v)} />

          {answers.alcohol === "Yes" && (
            <>
              <p style={{ ...helperStyle, marginTop: 24, fontWeight: 600, color: ink }}>
                Is this greater than 14 units per week?
              </p>
              <YesNo value={answers.alcoholOver14} onChange={(v) => choose("alcoholOver14", v)} />
            </>
          )}
        </>
      );

    case "rootMorphology":
      return (
        <>
          <h2 style={qStyle}>Root morphology</h2>
          <p style={helperStyle}>Assess from the available radiograph.</p>
          <PictureChoices options={ROOT_CARDS} shape="tall" value={answers.rootMorphology} onChange={(v) => choose("rootMorphology", v)} />
        </>
      );

    case "angulation":
      return (
        <>
          <h2 style={qStyle}>
            Angulation of impaction {arch === "upper" ? "(maxillary)" : "(mandibular)"}
          </h2>
          <p style={helperStyle}>
            {arch === "upper"
              ? "Angulation of the impacted maxillary third molar relative to the second molar."
              : "Angulation of the impacted tooth relative to the second molar."}
          </p>
          <PictureChoices options={ANGULATION_CARDS[arch]} value={answers.angulation} onChange={(v) => choose("angulation", v)} />
          {arch === "upper" && (
            <p style={{ ...helperStyle, marginTop: 14 }}>
              Note that the difficulty order differs from the mandible: vertical and disto-angular are
              the more straightforward; mesio-angular the more demanding.
            </p>
          )}
        </>
      );

    case "depth":
      return (
        <>
          <h2 style={qStyle}>
            Depth of impaction {arch === "upper" ? "(maxillary)" : "(mandibular)"}
          </h2>
          <p style={helperStyle}>
            {arch === "upper"
              ? "Depth of the maxillary third molar relative to the occlusal and cervical levels of the adjacent second molar."
              : "Pell & Gregory classification – depth relative to the adjacent second molar."}
          </p>
          <PictureChoices options={DEPTH_CARDS[arch]} rows value={answers.depth} onChange={(v) => choose("depth", v)} />
        </>
      );

    case "spaceAvailable":
      return (
        <>
          <h2 style={qStyle}>Available space (ramus relationship)</h2>
          <p style={helperStyle}>
            Pell & Gregory classification – space between the distal of the second molar and the
            anterior border of the ramus. Required for the surgical difficulty score.
          </p>
          <PictureChoices options={SPACE_CARDS} shape="square" rows value={answers.spaceAvailable} onChange={(v) => choose("spaceAvailable", v)} />
        </>
      );

    case "sinusProximity":
      return (
        <>
          <h2 style={qStyle}>Maxillary sinus proximity</h2>
          <p style={helperStyle}>
            Relationship of the root apices to the floor of the maxillary antrum.
          </p>
          <PictureChoices options={SINUS_CARDS} rows value={answers.sinusProximity} onChange={(v) => choose("sinusProximity", v)} />
        </>
      );

    case "buccalPalatal":
      return (
        <>
          <h2 style={qStyle}>Buccal / palatal position</h2>
          <p style={helperStyle}>
            Position of the crown within the alveolus, which determines the surgical approach.
          </p>
          {POSITION_CARDS ? (
            <PictureChoices options={POSITION_CARDS} value={answers.buccalPalatal} onChange={(v) => choose("buccalPalatal", v)} />
          ) : (
            <SingleSelect
              options={OPTION_GROUPS.buccalPalatal}
              value={answers.buccalPalatal}
              onChange={(v) => choose("buccalPalatal", v)}
            />
          )}
        </>
      );

    case "ianSigns":
      return (
        <>
          <h2 style={qStyle}>Please select any of the following that are present</h2>
          <p style={helperStyle}>
            Radiographic signs of inferior alveolar nerve proximity (Rood &amp; Shehab criteria). The
            three marked <em>predictive</em> are the ones RCS England associates with nerve injury;
            record any of the others that are present, but they do not on their own raise the risk
            level or prompt a coronectomy.
          </p>
          <MultiSelect
            items={IAN_SIGNS.map((sign) => ({
              ...sign,
              label: sign.rcs ? `${sign.label} \u2014 predictive` : sign.label,
            }))}
            values={answers.ianSigns}
            onToggle={(id) => toggleInList("ianSigns", id)}
          />
        </>
      );

    case "secondMolarRelation":
      return (
        <>
          <h2 style={qStyle}>Relationship to the second molar</h2>
          <p style={helperStyle}>
            Whether the third molar is impacted against the second molar, and the path of exit that leaves.
            This is the strongest anatomical predictor of difficulty in the upper arch.
          </p>
          <SingleSelect
            options={OPTION_GROUPS.secondMolarRelation}
            value={answers.secondMolarRelation}
            onChange={(v) => choose("secondMolarRelation", v)}
          />
        </>
      );

    case "tuberosityRisk":
      return (
        <>
          <h2 style={qStyle}>Please select any of the following that are present</h2>
          <p style={helperStyle}>
            Factors reported to predispose to maxillary tuberosity fracture. These are recorded as
            warnings; they carry no points and do not change the suggested provider.
          </p>
          <MultiSelect
            items={TUBEROSITY_RISKS}
            values={answers.tuberosityRisk}
            onToggle={(id) => toggleInList("tuberosityRisk", id)}
          />
        </>
      );

    case "crownState":
      return (
        <>
          <h2 style={qStyle}>Please select any of the following that are present</h2>
          <p style={helperStyle}>
            Clinical condition of the third molar itself. These are recorded as warnings and
            bear on whether coronectomy is available; they carry no points and do not change
            the suggested provider.
          </p>
          <MultiSelect
            items={CROWN_STATE}
            values={answers.crownState}
            onToggle={(id) => toggleInList("crownState", id)}
          />
        </>
      );

    case "mouthOpening":
      return (
        <>
          <h2 style={qStyle}>Does the patient have limited mouth opening?</h2>
          <p style={helperStyle}>Consider implications for surgical access and anaesthetic technique.</p>
          <YesNo value={answers.mouthOpening} onChange={(v) => choose("mouthOpening", v)} />
        </>
      );

    default:
      return null;
  }
}

/* Upper-arch artwork. Maxillary anatomy differs from mandibular, so angulation
   and depth have their own artwork rather than reusing the lower-arch diagrams.
   The three position slots below are still to be drawn: save each as a 500x500
   PNG on white in img/, run src/pictures.mjs, and set the slot to pic("name");
   the cards then show it. */
const U_ANGULATION_VERTICAL = pic("u-angulation-vertical");
const U_ANGULATION_MESIOANGULAR = pic("u-angulation-mesioangular");
const U_ANGULATION_DISTOANGULAR = pic("u-angulation-distoangular");
const U_ANGULATION_HORIZONTAL = pic("u-angulation-horizontal");
const U_POSITION_A = pic("u-position-a");
const U_POSITION_B = pic("u-position-b");
const U_POSITION_C = pic("u-position-c");
const SINUS_SEPARATE_IMG = pic("sinus-separate");
const SINUS_CLOSE_IMG = pic("sinus-close");
const SINUS_INTO_IMG = pic("sinus-into");
const POS_BUCCAL_IMG = null;
const POS_MID_IMG = null;
const POS_PALATAL_IMG = null;

/* Every drawing an arch can show, in the order its steps come. */
const ROOT_PICTURES = [TOOTH_CONICAL, TOOTH_STRAIGHT, TOOTH_CURVED];
const PICTURES = {
  lower: [...ROOT_PICTURES,
    ANGULATION_VERTICAL, ANGULATION_MESIOANGULAR, ANGULATION_DISTOANGULAR, ANGULATION_HORIZONTAL,
    POSITION_A, POSITION_B, POSITION_C, SPACE_CLASS_I, SPACE_CLASS_II, SPACE_CLASS_III],
  upper: [...ROOT_PICTURES,
    U_ANGULATION_VERTICAL, U_ANGULATION_MESIOANGULAR, U_ANGULATION_DISTOANGULAR, U_ANGULATION_HORIZONTAL,
    POS_BUCCAL_IMG, POS_MID_IMG, POS_PALATAL_IMG,
    SINUS_SEPARATE_IMG, SINUS_CLOSE_IMG, SINUS_INTO_IMG, U_POSITION_A, U_POSITION_B, U_POSITION_C].filter(Boolean),
};

/* The cards on each picture step: drawing, badge, name, and the definition where
   there is one. Until 24 December 2026 each of these steps offered every option
   twice, as a drawing and again in a list underneath. */
const card = (group, id, badge, src, title) => {
  const label = optionLabel(group, id);
  return { id, badge, src, title: title || label, text: title ? label : null };
};
const ROOT_CARDS = [
  card("rootMorphology", "conical", "1", TOOTH_CONICAL),
  card("rootMorphology", "straight", "2", TOOTH_STRAIGHT),
  card("rootMorphology", ROOT_CURVED, "3", TOOTH_CURVED),
];
const angulationCards = (vertical, mesial, distal, horizontal) => [
  card("angulation", "vertical", "1", vertical),
  card("angulation", ANG_MESIOANGULAR, "2", mesial),
  card("angulation", "distoangular", "3", distal),
  card("angulation", ANG_HORIZONTAL, "4", horizontal),
];
const ANGULATION_CARDS = {
  lower: angulationCards(ANGULATION_VERTICAL, ANGULATION_MESIOANGULAR, ANGULATION_DISTOANGULAR, ANGULATION_HORIZONTAL),
  upper: angulationCards(U_ANGULATION_VERTICAL, U_ANGULATION_MESIOANGULAR, U_ANGULATION_DISTOANGULAR, U_ANGULATION_HORIZONTAL),
};
const depthCards = (a, b, c) => [
  card("depth", DEPTH_A, "A", a, "Occlusal"),
  card("depth", DEPTH_B, "B", b, "Middle"),
  card("depth", DEPTH_C, "C", c, "Deep"),
];
const DEPTH_CARDS = {
  lower: depthCards(POSITION_A, POSITION_B, POSITION_C),
  upper: depthCards(U_POSITION_A, U_POSITION_B, U_POSITION_C),
};
const SPACE_CARDS = [
  card("spaceAvailable", SPACE_I, "I", SPACE_CLASS_I, "Adequate space"),
  card("spaceAvailable", SPACE_II, "II", SPACE_CLASS_II, "Reduced space"),
  card("spaceAvailable", SPACE_III, "III", SPACE_CLASS_III, "Within ramus"),
];
const SINUS_CARDS = [
  card("sinusProximity", SINUS_SEPARATE, "1", SINUS_SEPARATE_IMG, "Separate"),
  card("sinusProximity", SINUS_CLOSE, "2", SINUS_CLOSE_IMG, "Close / abutting"),
  card("sinusProximity", SINUS_INTO, "3", SINUS_INTO_IMG, "Into antrum"),
];
/* Null until the three position drawings exist; the step shows a list instead. */
const POSITION_CARDS = POS_BUCCAL_IMG && POS_MID_IMG && POS_PALATAL_IMG
  ? [
      card("buccalPalatal", POS_BUCCAL, "B", POS_BUCCAL_IMG),
      card("buccalPalatal", POS_MID, "M", POS_MID_IMG),
      card("buccalPalatal", POS_PALATAL, "P", POS_PALATAL_IMG),
    ]
  : null;

/* `shape` is how much of the square drawing carries anything: the angulation,
   depth and sinus drawings are wide with an empty band above and below, which is
   trimmed. `rows` puts the drawing beside its definition on a phone, so all the
   options fit on the screen. Styles are in Shell. */
function PictureChoices({ options, value, onChange, shape = "wide", rows = false }) {
  return (
    <div className={`tma-pics tma-pics-${options.length}${rows ? " tma-pics-rows" : ""}`}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          className="tma-pic"
          aria-pressed={value === o.id}
          onClick={() => onChange(o.id)}
        >
          <img src={o.src} alt="" width={500} height={500} className={`tma-art tma-art-${shape}`} />
          <span className="tma-pic-words">
            <span className="tma-pic-title">
              <span className="tma-pic-badge" aria-hidden="true">{o.badge}</span>
              {o.title}
            </span>
            {o.text && <span className="tma-pic-text">{o.text}</span>}
          </span>
        </button>
      ))}
    </div>
  );
}

function Advisory({ children }) {
  return (
    <div
      style={{
        display: "flex",
        gap: 10,
        marginTop: 18,
        background: FINDING.amber.fill,
        border: `1.5px solid ${FINDING.amber.line}`,
        borderLeft: `4px solid ${FINDING.amber.edge}`,
        borderRadius: 8,
        padding: "13px 16px",
      }}
    >
      <AlertTriangle size={16} color={amber} style={{ flexShrink: 0, marginTop: 2 }} />
      <p style={{ fontFamily: sans, fontSize: 13.5, color: ink, lineHeight: 1.55, margin: 0 }}>{children}</p>
    </div>
  );
}

const qStyle = { fontFamily: serif, fontSize: 22, color: ink, marginTop: 18, lineHeight: 1.35 };
const helperStyle = { fontFamily: sans, fontSize: 14, color: inkSoft, marginTop: 8, lineHeight: 1.55 };

const restartBtnStyle = {
  display: "flex",
  alignItems: "center",
  gap: 8,
  fontFamily: sans,
  fontSize: 14,
  fontWeight: 600,
  color: tealDeep,
  background: "transparent",
  border: `1.5px solid ${tealDeep}`,
  borderRadius: 8,
  padding: "11px 20px",
  cursor: "pointer",
  marginTop: 26,
};

const endBtnStyle = { ...restartBtnStyle, marginTop: 0 };

/* ---------- text to paste elsewhere (30 December 2026) ----------
   Two plain-text versions of a finished assessment: one for the clinical notes, one
   for a referral. Neither holds anything that names the patient, because the tool
   never asks for it. */
const copyText = async (text) => {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (e) {
    // No clipboard permission, or a browser without it: the older way
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    let done = false;
    try { done = document.execCommand("copy"); } catch (e2) {}
    document.body.removeChild(ta);
    return done;
  }
};
const lowerFirst = (t) => (/^[A-Z][a-z]/.test(t) ? t.charAt(0).toLowerCase() + t.slice(1) : t);
const longDate = (d) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

const notesText = ({ answers, rows, findings, score, floor, incomplete, date }) => {
  const lines = [`Third molar assessment, ${longDate(date)}`];
  if (answers.assessor && answers.assessor.trim()) lines.push(`Assessed by: ${answers.assessor.trim()}`);
  lines.push("");
  if (score) {
    lines.push(`Surgical difficulty: ${score.total} out of 10, ${lowerFirst(score.category)}`);
    lines.push(`Suggested provider: ${score.referral}`);
    if (score.referralEscalated) lines.push(`Raised above the difficulty score because of: ${score.referralFloorReasons.join("; ")}.`);
    if (score.referralConsult) lines.push(score.referralConsult);
  } else {
    lines.push(answers.radiograph === "No"
      ? "Provisional: no radiograph was available, so no surgical difficulty score was calculated."
      : `Provisional: ${incomplete}. No surgical difficulty score was calculated.`);
    if (floor) lines.push(`Suggested provider (minimum): ${floor.text} Set by: ${floor.reasons.join("; ")}.`);
  }
  lines.push("", "Recorded:");
  rows.forEach(([label, value]) => lines.push(`- ${label}: ${value || "\u2013"}`));
  const cautions = findings.filter((f) => f.level !== "teal");
  if (cautions.length) lines.push("", "Points to act on:");
  cautions.forEach((f) => lines.push(`- ${f.text}`));
  lines.push("", `Oral Surgery Assess, Third Molar Assessment. Guidance last checked ${CHECKED}.`);
  return lines.join("\n");
};

/* The referral. What a hospital department asks for and sends referrals back for
   leaving out: the reason and its history, what was found, the radiograph, the
   medical history with medication and allergies, and what is being asked for. The
   tool fills in what it holds. The rest is left in [square brackets], so a gap
   cannot be mistaken for an answer. */
/* The endocarditis items list every condition in their group. Whoever reads the referral
   needs to know which one this patient has. */
const inReferral = (id) => {
  const label = labelFor(MEDICAL_ITEMS_ALL, id);
  return /^ie(High|Moderate)$/.test(id) ? `${label.split(" \u2013 ")[0]} [which heart condition]` : label;
};
const referralText = ({ answers, score }) => {
  const upper = archOfTooth(answers.tooth) === "upper";
  const number = String(answers.tooth || "").slice(0, 2);
  const said = (group) => (answers[group] ? lowerFirst(optionLabel(group, answers[group])) : "[not recorded]");
  const listed = (items, ids, none) => (ids.length ? ids.map((id) => lowerFirst(labelFor(items, id))).join("; ") : none);
  const reasons = REASONS.filter((r) => answers.reasons.includes(r.id) && r.id !== "other").map((r) => r.said);
  if (answers.reasons.includes("other") || !reasons.length) reasons.push("[the reason]");
  const alcohol = answers.alcohol === "Yes"
    ? answers.alcoholOver14 === "Yes" ? "more than 14 units a week" : "14 units a week or fewer"
    : answers.alcohol === "No" ? "none" : "[not recorded]";
  const lines = [
    `Referral: ${answers.tooth} third molar`,
    "Urgency: routine",
    "",
    "REASON FOR REFERRAL",
    `The ${number} is being considered for extraction.`,
    `Reason: ${reasons.join("; ")}`,
    "History: [when it started, how often it happens, and treatment so far]",
    "",
    "EXAMINATION",
    "Eruption: [fully erupted, partially erupted or unerupted]",
    `Crown: ${answers.crownStateUnasked ? "[condition of the crown]" : listed(CROWN_STATE, answers.crownState, "nothing of note")}`,
    "Second molar: [sound, restored or decayed, and deepest probing depth]",
    "Opposing third molar: [present or absent, and any trauma from it]",
    `Mouth opening: ${answers.mouthOpening === "Yes" ? "restricted" : answers.mouthOpening === "No" ? "not restricted" : "[not recorded]"}`,
    "",
    "IMAGING",
  ];
  if (answers.radiograph === "No") {
    lines.push("Radiograph: none taken, because [the reason]");
  } else {
    lines.push("Radiograph: [OPT or periapical], taken [date], attached");
    lines.push(`Angulation: ${said("angulation")}`);
    lines.push(`Depth: ${said("depth")}`);
    if (upper) {
      lines.push(`Relationship to the second molar: ${said("secondMolarRelation")}`);
      lines.push(`Maxillary sinus: ${said("sinusProximity")}`);
      lines.push(`Position: ${said("buccalPalatal")}`);
      lines.push(`Tuberosity: ${listed(TUBEROSITY_RISKS, answers.tuberosityRisk, "no risk factors for fracture recorded")}`);
    } else {
      lines.push(`Space: ${answers.spaceAvailable ? optionLabel("spaceAvailable", answers.spaceAvailable) : "[not recorded]"}`);
    }
    lines.push(`Roots: ${said("rootMorphology")}`);
    if (!upper) lines.push(`Inferior alveolar nerve: ${listed(IAN_SIGNS, answers.ianSigns, "no radiographic signs of a close relationship")}`);
    if (score) lines.push(`Expected surgical difficulty: ${score.total} out of 10, ${lowerFirst(score.category).replace(" difficulty", "")}`);
  }
  lines.push(
    "",
    "PATIENT",
    `Age group: ${answers.ageGroup || "[not recorded]"}`,
    `Medical history: ${answers.medicalHistory === "Yes"
      ? answers.medicalItems.length ? answers.medicalItems.map(inReferral).join("; ") : "[details]"
      : answers.medicalHistory === "No" ? "nothing relevant recorded" : "[not recorded]"}`,
    "Medication: [names and doses, or none]",
    "Allergies: [what and the reaction, or none known]",
    `Smoker: ${answers.smoker ? answers.smoker.toLowerCase() : "[not recorded]"}. Alcohol: ${alcohol}`,
    "Support needed: [anxiety, mobility, interpreter or other, or none]",
    "",
    "REQUEST",
    "Treatment requested: [opinion only, or removal under local anaesthetic, sedation or general anaesthetic]",
    `Referred by: ${answers.assessor && answers.assessor.trim() ? answers.assessor.trim() : "[name]"}, [direct number]`
  );
  return lines.join("\n");
};

/* What a dentist would otherwise type, one tap each. Each rewrites its own line and
   leaves the rest of the text, edited or not, as it is. */
const REFERRAL_PICKS = [
  { line: "Urgency", ask: "Urgency", options: [["Routine", "routine"], ["Urgent", "urgent, because [the reason]"]] },
  { line: "Eruption", ask: "Eruption", options: [["Full", "fully erupted"], ["Partial", "partially erupted"], ["Unerupted", "unerupted"]] },
  { line: "Second molar", ask: "Second molar", options: [["Sound", "sound, deepest probing depth [mm]"], ["Restored", "restored, deepest probing depth [mm]"], ["Decayed", "decayed, deepest probing depth [mm]"]] },
  { line: "Opposing third molar", ask: "Opposing third molar", options: [["Absent", "absent"], ["Present", "present, no trauma from it"], ["Causing trauma", "present, and causing trauma"]] },
  { line: "Radiograph", ask: "Radiograph", film: true, options: [["OPT", "OPT, taken [date], attached"], ["Periapical", "periapical, taken [date], attached"]] },
  { line: "Treatment requested", ask: "Asking for", options: [["Opinion", "opinion only"], ["Local anaesthetic", "removal under local anaesthetic"], ["Sedation", "removal with sedation"], ["General anaesthetic", "removal under general anaesthetic"]] },
];
const setLine = (text, line, words) => {
  const at = new RegExp(`^${line}: .*$`, "m");
  return at.test(text) ? text.replace(at, () => `${line}: ${words}`) : `${text}\n${line}: ${words}`;
};
const startReferral = (base, picks = {}) => {
  let text = base;
  REFERRAL_PICKS.forEach((p) => {
    const chosen = p.options.find(([name]) => name === picks[p.line]);
    if (chosen && !(p.film && /^Radiograph: none taken/m.test(base))) text = setLine(text, p.line, chosen[1]);
  });
  return { base, picks, made: text, text };
};

function ReferralPanel({ base, value, onChange }) {
  const [said, setSaid] = useState("");
  const edited = value.text !== value.made;
  const stale = value.base !== base;
  /* An answer changed since this was written. Unedited text is simply written again;
     edited text is left alone, and the page says so. */
  useEffect(() => {
    if (stale && !edited) onChange(startReferral(base, value.picks));
  }, [stale, edited, base]);
  const noFilm = /^Radiograph: none taken/m.test(base);
  const gaps = (value.text.match(/\[[^\]\n]+\]/g) || []).length;
  const pick = (p, name, words) => {
    setSaid("");
    onChange({ ...value, picks: { ...value.picks, [p.line]: name }, text: setLine(value.text, p.line, words), made: setLine(value.made, p.line, words) });
  };
  return (
    <section className="tma-noprint tma-referral" aria-label="Referral summary" style={{ marginTop: 18, background: surface, border: `1.5px solid ${tealDeep}`, borderRadius: 12, padding: "20px 20px 18px" }}>
      <h3 style={{ fontFamily: serif, fontSize: 20, color: ink, margin: 0 }}>Referral summary</h3>
      <p style={{ fontFamily: sans, fontSize: 14, color: inkSoft, lineHeight: 1.55, margin: "6px 0 0" }}>
        For SCI Gateway, or your own referral form. Tap what applies, fill in the parts in [square brackets],
        then copy it. It holds nothing that names the patient.
      </p>
      {REFERRAL_PICKS.filter((p) => !(p.film && noFilm)).map((p) => (
        <div key={p.line} role="group" aria-label={p.ask} style={{ marginTop: 14 }}>
          <div style={{ fontFamily: sans, fontSize: 13.5, fontWeight: 600, color: ink, marginBottom: 6 }}>{p.ask}</div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {p.options.map(([name, words]) => {
              const on = (value.picks[p.line] || (p.line === "Urgency" ? "Routine" : null)) === name;
              return (
                <button
                  key={name}
                  type="button"
                  aria-pressed={on}
                  onClick={() => pick(p, name, words)}
                  style={{ fontFamily: sans, fontSize: 14, fontWeight: 600, padding: "10px 14px", minHeight: 44, borderRadius: 8, cursor: "pointer", border: `1.5px solid ${on ? tealDeep : border}`, background: on ? tealDeep : surface, color: on ? "#fff" : ink }}
                >
                  {name}
                </button>
              );
            })}
          </div>
        </div>
      ))}
      {stale && edited && (
        <div role="status" style={{ marginTop: 16, background: FINDING.amber.fill, border: `1.5px solid ${FINDING.amber.line}`, borderRadius: 8, padding: "12px 14px", fontFamily: sans, fontSize: 13.5, color: ink, lineHeight: 1.55 }}>
          An answer has changed since you edited this text. Check the text against the summary below, or{" "}
          <button type="button" onClick={() => onChange(startReferral(base, value.picks))} style={{ font: "inherit", fontWeight: 600, color: tealDeep, background: "transparent", border: "none", padding: 0, textDecoration: "underline", cursor: "pointer" }}>
            write it again
          </button>
          , which removes what you typed.
        </div>
      )}
      <label htmlFor="tma-referral-text" style={{ display: "block", fontFamily: sans, fontSize: 13.5, fontWeight: 600, color: ink, margin: "18px 0 6px" }}>
        Text to copy
      </label>
      <textarea
        id="tma-referral-text"
        value={value.text}
        onChange={(e) => { setSaid(""); onChange({ ...value, text: e.target.value }); }}
        rows={20}
        spellCheck={false}
        style={{ width: "100%", boxSizing: "border-box", fontFamily: sans, fontSize: 16 /* under 16 an iPhone zooms the page in */, lineHeight: 1.5, color: ink, background: "#FBFCFE", border: `1.5px solid ${border}`, borderRadius: 8, padding: "12px 14px", resize: "vertical" }}
      />
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "10px 14px", marginTop: 12 }}>
        <button
          type="button"
          onClick={async () => {
            const done = await copyText(value.text);
            setSaid(!done ? "Copy failed. Select the text above and copy it by hand."
              : gaps ? `Copied, with ${gaps} ${gaps === 1 ? "part" : "parts"} in [square brackets] still to fill in.` : "Copied. Paste it into the referral.");
          }}
          style={{ ...restartBtnStyle, marginTop: 0, color: "#fff", background: tealDeep }}
        >
          Copy the referral
        </button>
        <span style={{ fontFamily: sans, fontSize: 13.5, color: gaps ? amber : "#1D6B45" }} role="status">
          {said || (gaps ? `${gaps} ${gaps === 1 ? "part" : "parts"} in [square brackets] still to fill in` : "Every part is filled in")}
        </span>
      </div>
    </section>
  );
}

function Shell({ children, wide, width, hideTitle, compact }) {
  /* One width for the title, the screen under it and the site's footer, so they
     share a left edge. The summary used to sit 110px in from its own title. */
  const across = width || (wide ? 900 : 640);
  return (
    <div className="tma-shell"
      style={{
        minHeight: "100vh",
        background: bg,
        fontFamily: sans,
        padding: "40px 24px",
      }}
    >
      <style>{`
        .tma-step-count,
        .tma-step-bar {
          display: none;
        }
        .tma-pics {
          display: grid;
          gap: 10px;
          margin-top: 20px;
        }
        .tma-pics-3 {
          grid-template-columns: repeat(3, minmax(0, 1fr));
        }
        .tma-pics-4 {
          grid-template-columns: repeat(4, minmax(0, 1fr));
        }
        .tma-pic {
          display: flex;
          flex-direction: column;
          align-items: center;
          min-width: 0;
          background: ${surface};
          border: 1.5px solid ${border};
          border-radius: 10px;
          padding: 12px 10px;
          font: inherit;
          font-family: ${sans};
          color: ${ink};
          text-align: center;
          cursor: pointer;
        }
        .tma-pic[aria-pressed="true"] {
          background: #E8EEF9;
          border-color: ${tealDeep};
        }
        .tma-art {
          display: block;
          width: 100%;
          max-width: 150px;
          height: auto;
          object-fit: cover;
          border-radius: 6px;
        }
        .tma-art-wide {
          aspect-ratio: 3 / 2;
        }
        .tma-art-square,
        .tma-art-tall {
          aspect-ratio: 1;
          max-width: 124px;
        }
        .tma-pic-words {
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 4px;
          margin-top: 8px;
          min-width: 0;
        }
        .tma-pic-title {
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 5px 7px;
          font-size: 13.5px;
          font-weight: 600;
          line-height: 1.3;
        }
        .tma-pic-badge {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          min-width: 20px;
          height: 20px;
          padding: 0 5px;
          border-radius: 5px;
          background: ${tealDeep};
          color: #fff;
          font-family: ${mono};
          font-size: 11px;
          font-weight: 400;
        }
        .tma-pic-text {
          font-size: 13px;
          line-height: 1.4;
          color: ${inkSoft};
        }
        /* Phones (23 Dec 2026): the 13 numbered squares and the full header took
           the top half of every step. A one-line header and a thin bar replace
           them, and Back and Continue stay pinned to the foot of the screen. */
        @media (max-width: 700px) {
          .tma-shell {
            padding-top: 20px !important;
          }
          .tma-rail {
            display: none !important;
          }
          .tma-step-count {
            display: inline;
          }
          /* The answer just given runs on to a second line if it has to. It used
             to be cut short: "Crown: Carious or unrestorabl..." on a small phone. */
          .tma-recorded {
            text-align: right;
            text-wrap: balance;
          }
          .tma-step-bar {
            display: flex;
          }
          .tma-compact {
            margin-bottom: 0 !important;
          }
          .tma-next-label {
            flex: 1 0 100%;
          }
          .tma-compact .tma-eyebrow,
          .tma-compact .tma-byline {
            display: none !important;
          }
          /* Still read out by a screen reader; the bar above already shows which
             tool this is, and the line it took is the difference between seeing
             every option and scrolling for the last. */
          .tma-compact h1 {
            position: absolute;
            width: 1px;
            height: 1px;
            overflow: hidden;
            clip-path: inset(50%);
            white-space: nowrap;
          }
          .tma-nav {
            position: sticky;
            bottom: 0;
            z-index: 20;
            background: ${bg};
            margin-top: 24px !important;
            padding: 12px 0 calc(12px + env(safe-area-inset-bottom, 0px));
            border-top: 1px solid #d6dce8;
            box-shadow: 0 0 0 100vmax ${bg};
            clip-path: inset(0 -100vmax);
          }
          .tma-pics-4 {
            grid-template-columns: 1fr 1fr !important;
          }
          .tma-pics-4 .tma-pic-title,
          .tma-pics-rows .tma-pic-title {
            flex-direction: row;
          }
          .tma-pics-rows {
            grid-template-columns: 1fr !important;
          }
          .tma-pics-rows .tma-pic {
            flex-direction: row;
            justify-content: flex-start;
            gap: 14px;
            padding: 8px 14px 8px 8px;
            text-align: left;
          }
          .tma-pics-rows .tma-art {
            width: 104px;
            flex-shrink: 0;
          }
          .tma-pics-rows .tma-art-square {
            width: 88px;
          }
          .tma-pics-rows .tma-pic-words {
            margin-top: 0;
            align-items: flex-start;
          }
          .tma-pics-3 .tma-art-tall {
            max-width: 84px;
          }
        }

        /* A long answer used to be squeezed beside its label, a word to a line.
           Screens only: on paper the two columns are the right shape. */
        @media screen and (max-width: 700px) {
          .tma-row {
            flex-wrap: wrap;
            row-gap: 1px !important;
            padding: 5px 0;
            border-bottom: 1px solid #E8EDF5;
          }
          .tma-row-label {
            flex: 1 1 60% !important;
          }
          .tma-row-value {
            order: 3;
            flex: 1 0 100% !important;
            text-align: left !important;
          }
        }

        @media (display-mode: standalone) {
          .tma-install-hint {
            display: none !important;
          }
        }

        #root h2[tabindex="-1"]:focus {
          outline: none;
        }

        .tma-printonly {
          display: none;
        }

        body .osft, body .abt {
          padding-left: 24px;
          padding-right: 24px;
        }
        body .osft-in {
          max-width: ${across}px;
        }

        @media print {
          .tma-noprint {
            display: none !important;
          }
          .tma-printonly {
            display: block !important;
          }
          body {
            background: #fff !important;
          }
        }
      `}</style>
      <div style={{ maxWidth: across, margin: "0 auto" }}>
        <header className={compact ? "tma-head tma-compact" : "tma-head"} style={{ marginBottom: 34 }}>
          <div className="tma-eyebrow" style={{ fontFamily: mono, fontSize: 11, letterSpacing: "0.08em", color: teal, textTransform: "uppercase" }}>
            Oral Surgery · Chairside support tool
          </div>
          {!hideTitle && (
            <h1 style={{ fontFamily: serif, fontSize: 26, color: ink, marginTop: 6 }}>
              Third Molar Assessment
            </h1>
          )}
          <div className="tma-byline" style={{ fontFamily: sans, fontSize: 13, color: inkSoft, marginTop: 4 }}>
            Developed by Aiden McCann
            <br />
            Guidance last checked {CHECKED}
          </div>
        </header>
        {children}
      </div>
    </div>
  );
}
/* Last line of defence. A render error used to leave a blank page, and because
   the state that caused it is persisted, it came back on every reload with no way
   out short of clearing site data. This offers that clear-down as a button. */
class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { failed: false };
  }
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div style={{ background: bg, minHeight: "100vh", padding: "40px 22px" }}>
        <div style={{ maxWidth: 560, margin: "0 auto" }}>
          <h1 style={{ fontFamily: serif, fontSize: 24, color: ink }}>Something went wrong</h1>
          <p style={{ fontFamily: sans, fontSize: 15, color: inkSoft, lineHeight: 1.6 }}>
            The tool could not display this assessment. Clearing the saved progress and history
            stored in this browser will let you start again. This cannot be undone.
          </p>
          <button
            type="button"
            onClick={() => {
              try {
                localStorage.removeItem(STORAGE_KEY);
                localStorage.removeItem(HISTORY_KEY);
              } catch (e) {}
              window.location.reload();
            }}
            style={{
              fontFamily: sans,
              fontSize: 14,
              fontWeight: 600,
              color: "#fff",
              background: tealDeep,
              border: "none",
              borderRadius: 8,
              padding: "11px 20px",
              cursor: "pointer",
            }}
          >
            Clear saved data and start again
          </button>
        </div>
      </div>
    );
  }
}

const root = createRoot(document.getElementById("root"));
root.render(
  <ErrorBoundary>
    <ThirdMolarAssessment />
  </ErrorBoundary>
);

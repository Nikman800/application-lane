import assert from "node:assert/strict";
import { test } from "node:test";
import { legalQuestion } from "../src/shared/questions";

test("legal and eligibility questions are told apart from ordinary ones", () => {
  for (const label of [
    "Have you ever been convicted of a felony?",
    "Do you currently hold an active security clearance?",
    "Do you have any relatives currently working at Precisely?",
    "If you answered yes to having a relative/relatives that currently work at Precisely, please provide details",
    "Are you subject to a non-compete agreement?",
    "Have you ever been terminated or asked to resign from a position?",
    "This position is subject to export control regulations (ITAR). Are you a U.S. person?",
    "Are you a current or former government employee?",
    "Do you consent to a background check?",
    "Are you related to anyone who works at Acme?",
    "Are you related to any current employees?",
  ])
    assert.equal(legalQuestion(label), true, label);
  for (const label of [
    "How many years of Python experience do you have?",
    "What is your expected graduation date?",
    "Are you willing to relocate?",
    "How did you hear about us?",
    "Which best describes your hands-on experience building AI-powered applications?",
    "Describe a partner team you worked with.",
    "What discipline are you studying?",
    "Describe a time you terminated a project that was not working.",
    "Do you have experience in a multi-disciplinary team?",
    "LinkedIn Profile",
    // Paylocity: "related to this
    // role" is no relative; the question was neither drafted nor explained.
    "How many years of work experience do you have directly related to this role?",
    "Describe work you have done related to distributed systems.",
  ])
    assert.equal(legalQuestion(label), false, label);
});

// an employer: "Have you worked for a government
// entity…" was left though the applicant saved "Never a government employee
// or public official".
test("a saved never-in-government statement answers a government-employment question", async () => {
  const { profileSchema } = await import("../src/shared/model");
  const { proposals } = await import("../src/shared/matching");
  const ask = (label: string, government = "Never a government employee or public official") =>
    proposals(
      [{ id: "x", label, kind: "combobox", required: true, value: "", options: [], revision: 1, protected: false }],
      profileSchema.parse({ firstName: "A", lastName: "B", email: "a@example.test", confirmed: true, facts: [], legal: { government } }),
    )[0]?.value;
  assert.equal(ask("Have you worked for a government entity currently or in the past?"), "No");
  assert.equal(ask("Have you ever been employed by a government agency?"), "No");
  // Military service, relatives, or a statement that is not a plain never: not this one's to say.
  assert.equal(ask("Are you currently a US government employee or have you been in the past? (This includes military service)"), undefined);
  assert.equal(ask("Do you have relatives who work for a government agency?"), undefined);
  assert.equal(ask("Have you worked for a government entity currently or in the past?", "Worked at a state agency in 2021"), undefined);
});

// an employer: "Are you eligible to obtain a U.S.
// security clearance?" was left to the site, whose stored "No" stood. A U.S.
// citizen with no convictions, by the saved details, is.
test("a citizen with no convictions is eligible to obtain a security clearance", async () => {
  const { profileSchema } = await import("../src/shared/model");
  const { proposals } = await import("../src/shared/matching");
  const ask = (label: string, workAuthorization = "US Citizen", criminal = "No convictions and no pending charges") =>
    proposals(
      [{ id: "x", label, kind: "radio", required: false, value: "", options: ["Yes", "No"], revision: 1, protected: false }],
      profileSchema.parse({ firstName: "A", lastName: "B", email: "a@example.test", confirmed: true, facts: [], workAuthorization, legal: { criminal } }),
    )[0]?.value;
  const eligible = "Are you eligible to obtain a U.S. security clearance? This is typically based on having U.S. citizenship and successful completion and disposition of an extensive background investigation.";
  assert.equal(ask(eligible), "Yes");
  // Not a citizen, or a conviction on record: not this one's to say.
  assert.equal(ask(eligible, "Green card holder"), undefined);
  assert.equal(ask(eligible, "US Citizen", "One misdemeanor conviction in 2019"), undefined);
  // Holding one is another question.
  assert.equal(ask("Have you ever been granted a security clearance?"), undefined);
  // Nor, by the same details, does anything known stand in the way of one;
  // with a conviction on record that is not this one's to say.
  assert.equal(ask("Are you aware of anything that may prevent you from obtaining a government security clearance?"), "No");
  assert.equal(ask("Are you aware of anything that may prevent you from obtaining a government security clearance?", "US Citizen", "One misdemeanor conviction in 2019"), undefined);
});

//: preferences.md's "Do you hold an active
// security clearance? No" was taken as the answer to every question naming a
// security clearance, eligibility to obtain one included.
test("a saved answer about holding a clearance does not answer whether one could be obtained", async () => {
  const { profileSchema } = await import("../src/shared/model");
  const { proposals } = await import("../src/shared/matching");
  const applicant = profileSchema.parse({
    firstName: "A", lastName: "B", email: "a@example.test", confirmed: true, facts: [],
    workAuthorization: "US Citizen",
    legal: { criminal: "No convictions and no pending charges" },
    answers: [{ question: "Do you hold an active security clearance?", answer: "No" }],
  });
  const ask = (label: string) =>
    proposals([{ id: "x", label, kind: "radio", required: false, value: "", options: ["Yes", "No"], revision: 1, protected: false }], applicant)[0]?.value;
  assert.equal(ask("Are you eligible to obtain a U.S. security clearance? This is typically based on having U.S. citizenship and successful completion and disposition of an extensive background investigation."), "Yes");
  assert.equal(ask("Do you currently have an active security clearance?"), "No");
  // (What might prevent one is answered from the legal details, not the saved held-clearance answer.)
  assert.equal(ask("Are you aware of anything that may prevent you from obtaining a government security clearance?"), "No");
});

// A saved willingness to complete a background check answers a question
// asking whether the applicant is willing to undergo one; the model answered
// it from the saved words instead. Consent and authorization stay the applicant's.
test("a saved willingness to complete a background check answers whether they are willing to undergo one", async () => {
  const { profileSchema } = await import("../src/shared/model");
  const { proposals } = await import("../src/shared/matching");
  const ask = (label: string, options = ["Yes", "No"], screening = "Willing to complete a background check and drug screening") =>
    proposals(
      [{ id: "x", label, kind: options.length > 1 ? "radio" : "checkbox", required: true, value: "", options, revision: 1, protected: false }],
      profileSchema.parse({ firstName: "A", lastName: "B", email: "a@example.test", confirmed: true, facts: [], legal: { screening } }),
    )[0]?.value;
  const willing = "Are you willing to undergo a background check, in accordance with local laws and regulations?";
  assert.equal(ask(willing), "Yes");
  assert.equal(ask(willing, ["Yes"]), "Yes");
  assert.equal(ask("Would you be willing to submit to a drug screen?"), "Yes");
  // Asked as what they will do once offered the job (Oracle Recruiting).
  assert.equal(ask("If you receive a conditional offer of employment, will you submit to a drug test and background check?"), "Yes");
  assert.equal(ask("Will you complete a background check?"), "Yes");
  // Consent or authorization, or nothing saved: not this one's to say.
  assert.notEqual(ask("Do you consent to a background check?"), "Yes");
  assert.notEqual(ask("Are you willing to authorize a background check?"), "Yes");
  assert.notEqual(ask(willing, ["Yes", "No"], ""), "Yes");
});

// A form that limits applicants to the states it operates in: the saved state
// against the listed ones, then the saved willingness to relocate.
test("a question limiting applicants to listed states is answered from the saved state and willingness to relocate", async () => {
  const { profileSchema } = await import("../src/shared/model");
  const { proposals } = await import("../src/shared/matching");
  const label = "To be considered for employment opportunities at Acme, you must reside within or be willing to relocate to one of the 8 states in which Acme operates. This includes AL, AZ, AR, CO, GA, VT, WY, and WI.";
  const options = ["I live in one of the 8 states", "I do not live in and am NOT willing to relocate to one of the 8 states", "I do not live in but am willing to relocate to one of the 8 states"];
  const ask = (state: string, willingToRelocate = "Yes", shuffled = false) =>
    proposals(
      [{ id: "x", label, kind: "radio", required: true, value: "", options: shuffled ? [...options].reverse() : options, revision: 1, protected: false }],
      profileSchema.parse({ firstName: "Alex", lastName: "Rivera", email: "a@example.test", confirmed: true, facts: [], state, willingToRelocate }),
    )[0]?.value;
  assert.equal(ask("Georgia"), options[0]);
  assert.equal(ask("GA", "No", true), options[0]);
  assert.equal(ask("Virginia"), options[2]);
  assert.equal(ask("VA", "Yes", true), options[2]);
  assert.equal(ask("Virginia", "No"), options[1]);
  assert.equal(ask("Virginia", ""), undefined);
  assert.equal(ask(""), undefined);
});

test("a non-compete question that says to list N/A when there is none is answered so for an applicant saved as bound by none", async () => {
  const { profileSchema, legalDetailChoices } = await import("../src/shared/model");
  const { proposals } = await import("../src/shared/matching");
  const ask = (label: string, agreements = legalDetailChoices.agreements[0]) =>
    proposals(
      [{ id: "x", label, kind: "textarea", required: true, value: "", options: [], revision: 1, protected: false }],
      profileSchema.parse({ firstName: "Alex", lastName: "Rivera", email: "a@example.test", confirmed: true, facts: [], legal: { agreements } }),
    )[0]?.value;
  const asked = 'If you have a Non Competition/Non Solicitation Agreement with your present or previous employer, please describe the agreement below. If you do not, please list "N/A."';
  assert.equal(ask(asked), "N/A");
  assert.equal(ask("If you have a non-compete agreement with Acme, describe it. If none, write None"), "None");
  assert.equal(ask(asked, "Bound by a non-compete with Contoso until 2027"), undefined);
  assert.equal(ask("If you have a Non Competition Agreement with your present or previous employer, please describe the agreement below."), undefined);
});

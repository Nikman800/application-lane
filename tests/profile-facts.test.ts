import { test } from "node:test";
import assert from "node:assert/strict";
import { ageAnswer, ageInYears, profileFactAnswer } from "../src/shared/profile-facts";
import { profileSchema, type Field } from "../src/shared/model";
import { proposals } from "../src/shared/matching";
import { applicationQuestion, structuredFallbackField } from "../src/shared/questions";
import { fieldFallbackSources, writeFieldFallback } from "../src/server/field-fallback";
import { configSchema } from "../src/server/store";
import { writeAnswers } from "../src/server/answers";

const field = (label: string, overrides: Partial<Field> = {}): Field => ({
  id: label, label, kind: "radio", required: true, value: "", options: ["Yes", "No"], revision: 1, protected: false, ...overrides,
});
const profile = profileSchema.parse({
  firstName: "Alex", lastName: "Fixture", email: "alex@example.test", facts: [], confirmed: true, dateOfBirth: "2000-11-12", country: "United States",
  skills: ["TypeScript", "Python"],
  education: [
    { organization: "Test Graduate School", title: "Master of Science", fieldOfStudy: "Data Science", startDate: "2020-01", endDate: "2099-05", current: true },
    { organization: "Test College", title: "Bachelor of Science", fieldOfStudy: "Computer Science", startDate: "2010-01", endDate: "2014-05", current: false },
  ],
});
const now = new Date(2026, 10, 12, 12);
const value = (label: string, given = profile, overrides: Partial<Field> = {}) => proposals([field(label, overrides)], given)[0]?.value;

test("age calculation validates calendar dates and changes on the local birthday", () => {
  assert.equal(ageInYears("2008-11-12", new Date(2026, 10, 11, 23, 59)), 17);
  assert.equal(ageInYears("2008-11-12", now), 18);
  assert.equal(ageInYears("2004-02-29", new Date(2026, 1, 28)), 21);
  assert.equal(ageInYears("2004-02-29", new Date(2026, 2, 1)), 22);
  for (const date of ["", "2001-02-29", "2000-13-01", "2000-04-31", "2027-01-01", "11/12/2000"])
    assert.equal(ageInYears(date, now), undefined, date);
});

test("captured age threshold wordings fill from birth date without another saved answer", () => {
  for (const label of ["Are you 18 or older?", "Are you age 18 or over?", "At the time of application, are you 18+ years of age?", "At the time of applying, are you 18 years of age or older?", "Are you 18 years of age or older today?", "Are you at least 18 years old?", "Are you eighteen years of age or older?", "Are you over the age of 18?", "Are you 21 years old or older?"])
    assert.equal(value(label), "Yes", label);
  const younger = { ...profile, dateOfBirth: `${new Date().getFullYear() - 16}-01-01` };
  assert.equal(value("Are you 18 or older?", younger), "No");
  assert.equal(value("Are you under 18?", younger), "Yes");
  assert.equal(value("Are you 18 or older?", profile, { kind: "combobox", options: [] }), "Yes");
  assert.equal(value("Are you 18 or older?", profile, { options: ["Yes, I am 18 or older", "No, I am under 18"] }), "Yes, I am 18 or older");
});

test("age comparisons distinguish strict, inclusive and inverse boundaries", () => {
  const birthday = { ...profile, dateOfBirth: "2008-11-12" };
  for (const [label, expected] of [["Are you 18 or older?", "Yes"], ["Are you over 18?", "No"], ["Are you under 18?", "No"], ["Are you 18 or younger?", "Yes"], ["Are you at least 21?", "No"]])
    assert.equal(ageAnswer(field(label), birthday, now)?.value, expected, label);
});

// "…or will you be within the next 6 months?" (Oracle Recruiting) makes the
// question true for anyone of age now or soon: Yes for an adult, and nothing
// rather than a No for someone younger, who may turn 18 in time.
test("an age question that also counts the coming months says Yes for an adult and never No", () => {
  const label = "Are you over the age of 18 or will you be within the next 6 months?";
  assert.equal(value(label), "Yes");
  assert.equal(value(label, { ...profile, dateOfBirth: "", age18OrOlder: "Yes" }), "Yes");
  const younger = { ...profile, dateOfBirth: `${new Date().getFullYear() - 16}-01-01` };
  assert.equal(value(label, younger), undefined);
});

test("missing or contradictory birthdays never invent age answers", () => {
  assert.equal(value("Are you 18 or older?", { ...profile, dateOfBirth: "" }), undefined);
  assert.equal(value("Are you 18 or older?", { ...profile, dateOfBirth: "2001-02-29" }), undefined);
  assert.equal(value("Are you 18 or older?", { ...profile, age18OrOlder: "No" }), undefined);
  const saved = { ...profile, dateOfBirth: "", age18OrOlder: "Yes" };
  assert.equal(value("Are you 18 or older?", saved), "Yes");
  assert.equal(value("Are you under 18?", saved), "No");
  assert.equal(value("Are you over 18?", saved), undefined);
  assert.equal(value("Are you at least 21?", saved), undefined);
});

test("age words do not answer combined eligibility, future dates, experience or attestations", () => {
  for (const label of ["Are you 18 or older and willing to work nights?", "Are you 18 or older? Can you work nights?", "Will you be 18 by the start of the internship?", "Do you have 18 years of experience?", "I certify that I am at least 18 years old", "Please confirm that you meet the minimum age requirement for employment in your state."])
    assert.equal(value(label), undefined, label);
  assert.equal(value("Are you 18 or older?", { ...profile, answers: [{ question: "Are you 18 or older?", answer: "No" }] }), "No");
  assert.equal(value("Are you 18 or older?", profile, { protected: true }), undefined);
  assert.equal(value("Are you 18 or older?", profile, { value: "No" }), undefined);
});

test("numeric age and birth date use a validated birthday that stays out of AI sources", () => {
  assert.equal(profileFactAnswer(field("How old are you?", { kind: "number", options: [] }), profile, now)?.value, "26");
  assert.equal(profileFactAnswer(field("Date of birth", { kind: "date", options: [] }), profile, now)?.value, "2000-11-12");
  assert.equal(profileFactAnswer(field("Date of birth (DD/MM/YYYY)", { kind: "text", options: [] }), profile, now)?.value, "12/11/2000");
  assert.equal(profileFactAnswer(field("Age", { options: [] }), { ...profile, dateOfBirth: "2000-02-31" }, now), undefined);
  assert.ok(fieldFallbackSources(profile).every(source => !/2000-11-12|date of birth/i.test(source.text)));
});

test("current and completed degree questions select different education facts", () => {
  const options = ["Associate degree", "Bachelor’s degree", "Master’s degree", "PhD or other doctoral degree", "Other"];
  for (const label of ["What degree are you currently pursuing?", "What degree are you currently enrolled in?", "What degree are you currently working toward?", "What is your Current Degree Program?", "Degree In Progress"])
    assert.equal(value(label, profile, { options }), "Master’s degree", label);
  assert.equal(value("What is the highest level of education you have completed?", profile, { options }), "Bachelor’s degree");
  assert.equal(value("Highest Degree Achieved", profile, { options }), "Bachelor’s degree");
  assert.equal(value("What is your highest level of education (completed or in-progress)", profile, { options }), "Master’s degree");
  assert.equal(value("What degree are you currently pursuing?You must be currently pursuing a degree to be eligible for an internship.", profile, { options }), "Master’s degree");
  const question = "Please indicate your degree of study";
  assert.equal(value(`${question}: Masters/phD`, profile, { kind: "checkbox", question }), "Yes");
  assert.equal(value(`${question}: Bachelors`, profile, { kind: "checkbox", question }), undefined); // An unchecked box already says No.
});

test("enrollment predicates check the named program and exclude future study", () => {
  assert.equal(value("Are you currently pursuing a Masters Degree?"), "Yes");
  assert.equal(value("5. Are you currently working towards a Bachelors or Master’s Degree?"), "Yes");
  assert.equal(value("Are you currently pursuing a Doctorate Degree?"), "No");
  const future = { ...profile, education: [{ ...profile.education[0], startDate: "2098-01" }] };
  assert.equal(value("What degree are you currently pursuing?", future, { options: [] }), undefined);
  assert.equal(value("Are you currently pursuing a Masters Degree?", { ...profile, education: [] }), undefined);
});

test("education status, major and institution fields use the appropriate row", () => {
  assert.equal(value("What is/was your major or field of study?", profile, { kind: "text", options: [] }), "Data Science");
  assert.equal(value("Current school or university:", profile, { kind: "text", options: [] }), "Test Graduate School");
  assert.equal(value("Level (High School,College, University, Other)", profile, { section: "Education", index: 1, options: ["High School", "College", "University", "Other"] }), "College");
  assert.equal(value("Education Level", profile, { section: "Education", index: 1, options: [] }), "Bachelor of Science");
  assert.equal(value("Please choose the appropriate Degree Status", profile, { section: "Education", index: 1, options: ["Completed", "In Progress"] }), "Completed");
  assert.equal(value("Please choose the appropriate Degree Status", profile, { section: "Education", index: 0, options: ["Completed", "In Progress"] }), "In Progress");
});

test("diploma checks require completed study and preserve exact saved answers", () => {
  for (const label of ["* Do you have a High school diploma or GED? Yes No", "Do you have a minimum of High School Diploma or GED?", "Have you obtained a High School Diploma, Secondary School Certificate, or equivalent (GED, etc.)?", "Do you have a Bachelor's Degree?"])
    assert.equal(value(label), "Yes", label);
  const ongoing = { ...profile, education: [profile.education[0]] };
  assert.equal(value("Do you have a high school diploma or GED?", ongoing), undefined);
  assert.equal(value("Do you have a Bachelor's Degree in Computer Science and a security clearance?"), undefined);
  const label = "Do you have a high school diploma or GED?";
  assert.equal(value(label, { ...profile, answers: [{ question: label, answer: "No" }] }), "No");
});

test("simple contact and skills fields use saved values without choosing preferences", () => {
  for (const label of ["Preferred Name (Optional)", "Preferred Name (if applicable)", "Preferred Name | What would you like us to call you?"])
    assert.equal(value(label, profile, { kind: "text", options: [] }), "Alex", label);
  assert.equal(value("Skills", profile, { kind: "text", options: [] }), "TypeScript, Python");
  assert.equal(value("What is your preferred coding language?", profile, { options: ["Python", "TypeScript"] }), undefined);
  assert.equal(value("Address Line 2(optional)", { ...profile, addressLine2: "Unit 2" }, { kind: "text", options: [], required: false }), "Unit 2");
  assert.equal(value("Address Line 2(optional)", profile, { kind: "text", options: [], required: false }), undefined);
});

test("explicit programming skills answer simple any-language checks, never stronger claims", () => {
  assert.equal(value("Do you have experience with at least one general-purpose programming language such as Java, Python, C++, C#, Go, Rust, or TypeScript?"), "Yes");
  assert.equal(value("Do you have experience with at least one programming language, such as JavaScript, TypeScript, Python, or Java?"), "Yes");
  for (const label of ["Do you have experience with at least one programming language such as C++, C#?", "Do you have professional experience with at least one programming language such as Python?", "Do you have experience with at least one programming language such as Python and database administration?", "Do you have 5 years of experience with Python?"])
    assert.equal(value(label), undefined, label);
  const cpp = { ...profile, skills: ["C++"] };
  assert.equal(value("Do you have experience with at least one programming language such as C#?", cpp), undefined);
  assert.equal(value("Do you have experience with at least one programming language such as C++?", cpp), "Yes");
  assert.equal(value("How many years of work experience do you have?", { ...profile, yearsExperience: 0 }, { kind: "select", options: ["None", "1 - 2", "3+"] }), "None");
  assert.equal(value("How many years of software development experience do you have?", { ...profile, yearsExperience: 4 }), undefined);
});

test("calculated questions and absent optional contact fields never call AI", async () => {
  const fields = [field("Are you 18 or older?"), field("What degree are you currently pursuing?", { kind: "text", options: [] }), field("Date of birth", { kind: "text", options: [] }), ...["Address Line 2", "Phone Extension", "Alternate Phone Number", "Suffix"].map(label => field(label, { kind: "text", options: [], required: false }))];
  for (const f of fields) {
    assert.equal(applicationQuestion(f), false, f.label);
    assert.equal(structuredFallbackField(f, true), false, f.label);
  }
  // An unreachable endpoint fails the test if any model call is attempted.
  const result = await writeFieldFallback(configSchema.parse({ endpoint: "http://127.0.0.1:1/v1", token: "test-token-".repeat(4) }), {
    applicationId: "00000000-0000-4000-8000-000000000001", operation: 1, profileRevision: 1, title: "Engineer", description: "", url: "https://example.test/job", fields,
  }, profile, new AbortController().signal);
  assert.deepEqual(result, { drafts: [], warnings: [] });
});

test("AI endpoints exclude ordinary profile answers even when an older client requests them", async () => {
  const config = configSchema.parse({ endpoint: "http://127.0.0.1:1/v1", token: "test-token-".repeat(4) });
  const who = { ...profile, phoneDeviceType: "Mobile", answers: [{ question: "When can you start?", answer: "Immediately" }] };
  const request = { applicationId: "00000000-0000-4000-8000-000000000001", operation: 1, profileRevision: 1, title: "Engineer", description: "", url: "https://example.test/job", fields: [field("Phone Device Type", { kind: "combobox", options: ["Mobile", "Home"] })] };
  assert.deepEqual(await writeFieldFallback(config, request, who, new AbortController().signal), { drafts: [], warnings: [] });
  const written = await writeAnswers(config, { ...request, fields: [field("When can you start?", { kind: "textarea", options: [] })] }, who, { profile: "", preferences: "", guidance: "", warnings: [] }, new AbortController().signal);
  assert.deepEqual(written.answers, []);
});

test("fallback grounds unfamiliar working-age questions in the posting and private age check", async (t) => {
  const novel = field("Have you reached the minimum working age for this role?", { kind: "combobox", options: [] });
  const other = field("Do you meet the age requirement for employment at this location?");
  const combined = field("Are you of working age and able to work nights?");
  const outside = field("Are you old enough to work in Canada?");
  const degree = field("Select the most advanced academic credential you have earned", { kind: "select", options: ["Bachelor of Science", "Master of Science"] });
  const rights = field("Do you have permission to work at this job's location?");
  const proof = field("Can you show documents establishing your permission to work at this location?");
  const withAuthorization = profileSchema.parse({ ...profile, workAuthorization: [{ country: "US", status: "authorized" }] });
  assert.deepEqual(proposals([novel, other, combined, outside, degree, rights, proof], { ...withAuthorization, applyingTo: { country: "US" } }), []);

  const config = configSchema.parse({ endpoint: "http://127.0.0.1:1/v1", model: "fixture", token: "test-token-".repeat(4) });
  const request = {
    applicationId: "00000000-0000-4000-8000-000000000001", operation: 1, profileRevision: 1, title: "Engineer", description: "Design software.",
    url: "https://example.test/job", postingLocation: "San Jose, United States of America",
  };
  let prompt = "";
  let payload: { job: { country?: string; location?: string }; sources: { id: string; text: string }[]; fields: { id: string; label: string }[] };
  let askForVerifiedAge = true;
  t.mock.method(globalThis, "fetch", async (_input: unknown, init: RequestInit) => {
    const { messages } = JSON.parse(String(init.body));
    prompt = messages[0].content;
    payload = JSON.parse(messages[1].content);
    const suggestions = payload.fields.map(({ id, label }) => {
      if (label === degree.label) return { fieldId: id, value: "Bachelor of Science", sourceIds: ["derived.highestCompletedDegree"] };
      if (label === rights.label || label === proof.label) return { fieldId: id, value: "Yes", sourceIds: ["derived.workAuthorization"] };
      return askForVerifiedAge
        ? { fieldId: id, check: "workingAge" }
        : { fieldId: id, value: "Yes", sourceIds: ["profile.age18OrOlder"] };
    });
    return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ suggestions }) } }] });
  });

  const answer = (fields: Field[], postingLocation = request.postingLocation, who = profile, legalAnswers: "details" | "any" = "details") =>
    writeFieldFallback(config, { ...request, fields, postingLocation, legalAnswers }, who, new AbortController().signal);
  const known = await answer([novel, other, combined, outside, degree, rights, proof], request.postingLocation, withAuthorization);
  assert.deepEqual(known.drafts.map((draft) => draft.value), ["Yes", "Yes", "", "", "Bachelor of Science", "Yes", ""]);
  assert.deepEqual(payload!.job.country, "US");
  assert.equal(payload!.job.location, request.postingLocation);
  assert.doesNotMatch(JSON.stringify(payload!), /2000-11-12|date of birth/i);
  assert.match(known.drafts[0].source || "", /working-age threshold.*US/);
  assert.match(known.drafts[4].source || "", /Highest completed degree: Bachelor of Science/);
  assert.match(prompt, /cite an applicable Legal and eligibility source/);

  const unknown = await answer([novel], "Remote");
  assert.equal(unknown.drafts[0].value, "");
  assert.equal(unknown.drafts[0].skipReason, "The posting's country is unknown.");
  assert.ok(!payload!.sources.some(({ id }) => id === "derived.workingAge"));
  const unsupported = await answer([novel], "Tokyo, Japan");
  assert.match(unsupported.drafts[0].skipReason || "", /no supported working-age rule/);
  const conflict = await answer([novel], request.postingLocation, { ...profile, age18OrOlder: "No" }, "any");
  assert.match(conflict.drafts[0].skipReason || "", /saved age information disagrees/);
  assert.doesNotMatch(prompt, /cite an applicable Legal and eligibility source/);

  askForVerifiedAge = false;
  const unverified = await answer([novel], request.postingLocation, { ...profile, age18OrOlder: "Yes" });
  assert.equal(unverified.drafts[0].value, "", "a bare model Yes citing age alone is not applied");
});

test("a row's own state asked as Employer State or Province is the row's, by name and code, never the home state", () => {
  const rows = profileSchema.parse({
    firstName: "Alex", lastName: "Rivera", email: "alex@example.test", facts: [], confirmed: true, country: "United States", state: "Virginia",
    work: [{ organization: "Acme", title: "Engineer", location: "Phoenix, AZ", startDate: "2024-01", endDate: "2024-06" }],
  });
  const employer = proposals([field("Employer State or Province", { kind: "combobox", options: [], section: "Experience", index: 0 })], rows)[0];
  assert.equal(employer?.value, "Arizona");
  assert.ok(employer?.choices?.includes("AZ"));
});

// A Workday questionnaire's "Are you of legal age to work in the country in
// which this position will be based?" (an unopened Yes/No list): the job's
// country, from its posting, sets the age, and an adult is of working age in
// a country Lane knows. It went to the AI step, which declined.
test("legal working age in the job's country is answered for an adult where the country is known", () => {
  const label = "Are you of legal age to work in the country in which this position will be based?";
  const list = { kind: "combobox" as const, options: [] };
  const inUS = { ...profile, applyingTo: { country: "United States", location: "San Jose, CA" } };
  assert.equal(profileFactAnswer(field(label, list), inUS, now)?.value, "Yes");
  assert.equal(profileFactAnswer(field(label), inUS, now)?.value, "Yes");
  // The saved 18+ answer alone, with no birthday, is evidence too.
  assert.equal(profileFactAnswer(field(label, list), { ...inUS, dateOfBirth: "", age18OrOlder: "Yes" }, now)?.value, "Yes");
  // Unknown or unlisted country, no country, a minor, or facts that disagree: left.
  assert.equal(profileFactAnswer(field(label, list), profile, now), undefined);
  assert.equal(profileFactAnswer(field(label, list), { ...profile, applyingTo: { country: "Japan" } }, now), undefined);
  assert.equal(profileFactAnswer(field(label, list), { ...inUS, dateOfBirth: "2010-01-01" }, now), undefined);
  assert.equal(profileFactAnswer(field(label, list), { ...inUS, age18OrOlder: "No" }, now), undefined);
  assert.equal(profileFactAnswer(field(label, list), { ...inUS, dateOfBirth: "", age18OrOlder: "" }, now), undefined);
  // Never the AI step's to guess, and not an authorization or document question.
  assert.equal(value(label, profile), undefined);
  assert.equal(value(label, inUS), "Yes");
  assert.equal(profileFactAnswer(field("If you are offered employment, can you provide documentation establishing your identity and right to work in the country where this position will be based?"), inUS, now), undefined);
  assert.equal(profileFactAnswer(field("Are you legally authorized to work in the country in which this position will be based?"), inUS, now), undefined);
  // A second question after it is not the age's to answer: "Yes" said yes to both.
  assert.equal(profileFactAnswer(field(`${label} Will you now or in the future require sponsorship?`, list), inUS, now), undefined);
});

// "Do you intend to return to a degree-seeking program at the conclusion of
// the internship for at least 1 more term?" (Ashby): a degree under way until
// the internship's end, named in its title, says Yes.
test("returning to a degree program after the internship is answered from the role's education and the internship's end", () => {
  const label = "Do you intend to return to a degree-seeking program at the conclusion of the internship for at least 1 more term?";
  const role = (title: string, endDate = "2027-12") => ({
    ...profile,
    education: [{ ...profile.education[0], endDate }, profile.education[1]],
    applyingTo: { title },
  });
  assert.equal(profileFactAnswer(field(label), role("Software Engineering Intern - Apps (May/June - December 2027)"), now)?.value, "Yes");
  assert.equal(profileFactAnswer(field(label), role("Machine Learning Intern, Summer 2027"), now)?.value, "Yes");
  // A degree that ends before the internship, or a title with no end: left.
  assert.equal(profileFactAnswer(field(label), role("Software Engineering Intern (May - December 2027)", "2027-05"), now), undefined);
  assert.equal(profileFactAnswer(field(label), role("Software Engineering Intern"), now), undefined);
  assert.equal(value(label, role("Software Engineering Intern")), undefined);
});

// SuccessFactors' Formal Education asks "What is the highest level of education you
// have completed, if any?" in every row, a list read when opened (no options at
// first). It is the applicant's highest finished degree in each row: the
// master's row is not "Degree In Progress" (the applicant: "I have completed a
// Bachelors degree").
test("each Formal Education row's highest completed level is the highest finished degree", () => {
  const ask = "What is the highest level of education you have completed, if any?";
  const row = (index: number) => ({ kind: "combobox" as const, options: [], section: "Formal Education", index });
  assert.equal(value(ask, profile, row(0)), "Bachelor of Science");
  assert.equal(value(ask, profile, row(1)), "Bachelor of Science");
  assert.equal(value(ask, profile, { kind: "combobox", options: [], section: "Education", index: 0 }), "Bachelor of Science");
});

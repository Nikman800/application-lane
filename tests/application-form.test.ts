import assert from "node:assert/strict";
import { test } from "node:test";
import { applicationForm, openedForApplication } from "../src/extension/application-form";
import type { Field, Observation } from "../src/shared/model";

const field = (kind: string, label: string, extra: Partial<Field> = {}): Field => ({
  id: "field", kind, label, value: "", required: true, protected: false, options: [], revision: 1, ...extra,
});
const page = (changes: Partial<Observation>): Observation => ({
  documentId: "document", url: "https://careers.example.test/documents", title: "Documents", description: "", ats: "generic",
  fields: [], paused: false, blockers: [], canAdvance: false, atReview: false, ...changes,
});

test("a requested fill may attach a named document without using it as proof for a repair", () => {
  const documents = page({ fields: [field("file", "Cover Letter", { documentKind: "cover" })] });
  assert.equal(applicationForm(documents, { allowNamedUpload: true }), true);
  assert.equal(applicationForm(documents), false);
  assert.equal(applicationForm({ ...documents, applicationContainer: true }), true);
  assert.equal(applicationForm(page({ fields: [field("file", "Choose a file")] }), { allowNamedUpload: true }), false);

  const listing = { ...documents, url: "https://example.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX/jobs" };
  assert.equal(applicationForm(listing, { allowNamedUpload: true }), false);
});

test("a password prompt still blocks a bare sign-in page but allows a recognized application", () => {
  const signIn = page({
    fields: [field("email", "Email")], atReview: true, blockers: ["Sign in or create your account manually."],
  });
  assert.equal(applicationForm(signIn, { allowNamedUpload: true }), false);
  assert.equal(applicationForm({ ...signIn, applicationContainer: true }), true);
});

// Tesla's Apply opens its form in a new tab, which stayed out of the
// application until attached by hand. The form's tab is the application's;
// another posting the page links to is not.
test("a tab opened from a posting is the application's when it is its form", () => {
  const posting = "https://www.tesla.com/careers/search/job/internship-software-engineer-si-hardware-architecture-simulation-winter-spring-2027-290756";
  assert.equal(openedForApplication("https://www.tesla.com/careers/search/job/apply/290756", posting), true);
  assert.equal(openedForApplication("https://boards.example.test/acme/jobs/123/application", "https://acme.example.test/careers/engineer"), true);
  assert.equal(openedForApplication("https://www.tesla.com/careers/search/job/internship-data-engineer-energy-287982", posting), false);
  assert.equal(openedForApplication("https://www.tesla.com/legal/privacy", posting), false);
  assert.equal(openedForApplication("not a url", posting), false);
});

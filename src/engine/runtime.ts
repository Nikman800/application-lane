import {
  interpretConfig,
  searchListDropdown,
  matchesSiteConfig,
  paths,
  queryXPathAll,
  type InterpreterOptions,
} from "./config/interpreter";
import { configs, globals } from "./config/catalog";
import type { InputSelector } from "./config/schema";
import type { Profile } from "../shared/model";
import { labelText } from "./page/labels";

function siteConfig() {
  const matching = configs.filter((config) =>
    matchesSiteConfig(config, location.href, document),
  );
  // Prefer a host-specific configuration over a generic embedded ATS probe.
  const direct = (urls: string[]) =>
    urls.some((pattern) =>
      new RegExp(
        `^${pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*+/g, ".*")}$`,
        "i",
      ).test(location.href),
    );
  matching.sort((a, b) => Number(direct(b.urls)) - Number(direct(a.urls)));
  return matching[0];
}

export async function fillDocument(
  profile: Profile,
  options: InterpreterOptions,
  fileControl?: HTMLElement,
) {
  const config = siteConfig();
  if (!config) return { statuses: [], ats: undefined };
  const file = fileControl && configuredFileControls().find((field) => field.element === fileControl);
  if (fileControl && !file)
    throw new Error("Configured file control is no longer available.");
  const scopedConfig = file ? {
    ...config,
    inputSelectors: [["file", [{ path: ".", valueRequired: false, actions: file.actions }]]] as typeof config.inputSelectors,
  } : config;
  return {
    ats: config.ats,
    statuses: await interpretConfig(
      document,
      location.href,
      scopedConfig,
      globals,
      profile,
      file ? { ...options, context: file.element } : options,
    ),
  };
}

// Whether the page has an empty resume slot its site rewrites the form from
// (the rule's resumeFirstPaths): the resume then goes first and alone.
// Whether this page's site parses an uploaded resume late (slowResumeParse).
export function slowResumeParse(): boolean {
  return Boolean(siteConfig()?.slowResumeParse);
}

export function resumeSlotOpen(): boolean {
  const config = siteConfig();
  return paths(config?.resumeFirstPaths).some((path) => queryXPathAll(document, path).length > 0);
}

// The documents this page takes through its site config's upload steps,
// including those that start from something other than a file box
// (Greenhouse's upload group, Oracle's upload buttons, TikTok's resume
// section): their keys ("resume", "coverLetter"). A step with none of these,
// no file box and nothing left empty finishes without waiting for the
// tailored documents (background.ts). Relative paths are also looked for
// from the document itself, so a step is never taken for one without them.
export function configUploadSlots(): string[] {
  const config = siteConfig();
  if (!config) return [];
  const contexts: (Document | Element)[] = [document, ...paths(config.containerPath).flatMap((path) => queryXPathAll(document, path))];
  const found = new Set<string>();
  const walk = (entries: InputSelector[]) => {
    for (const [key, choices] of entries)
      for (const choice of choices) {
        if (typeof choice === "string") continue;
        if (choice.inputSelectors) walk(choice.inputSelectors);
        const methods = [choice.method, ...(choice.actions || []).map((action) => action.method)];
        if (!methods.some((method) => method && /^upload/i.test(method))) continue;
        const matched = paths(choice.path).some((path) =>
          path.startsWith(".")
            ? contexts.some((context) => queryXPathAll(document, path, context).length > 0)
            : queryXPathAll(document, path).length > 0,
        );
        if (matched) found.add(key);
      }
  };
  walk(config.inputSelectors);
  return [...found];
}

// Some sites expose a document slot before creating its native file input.
// Track the slot itself so missing documents and manual uploads stay visible.
export function configuredFileControls() {
  const config = siteConfig();
  return (config?.trackedInputSelectors || [])
    .filter((selector) => selector.kind === "file")
    .flatMap((selector) =>
      paths(selector.fieldPath).flatMap((path) => queryXPathAll(document, path)).map((element) => {
        const nodes = (path: string | string[] | undefined) =>
          paths(path).flatMap((p) => queryXPathAll(document, p, element));
        return {
          element: element as HTMLElement,
          label: selector.label || nodes(selector.labelPath).map(labelText).join(" "),
          // A native file input names its own file (JazzHR's resume, kept
          // behind an "Attach resume" link).
          value: selector.inputTextPath
            ? nodes(selector.inputTextPath).map((node) => node.textContent?.trim() || "").join(" ")
            : element instanceof HTMLInputElement && element.type === "file" ? element.files?.[0]?.name || "" : "",
          required: nodes(selector.requiredPath).length > 0,
          actions: selector.fillActions || [],
        };
      }),
    );
}

// Custom radios can keep the question outside the group and each option's
// label in its shadow root (ADP). Use the site's tracked selectors for both.
export function configuredRadioControls() {
  const config = siteConfig();
  return (config?.trackedInputSelectors || [])
    .filter((selector) => selector.optionsPath)
    .flatMap((selector) =>
      paths(selector.fieldPath).flatMap((path) => queryXPathAll(document, path)).flatMap((field) => {
        const nodes = (path: string | string[] | undefined, context = field) =>
          paths(path).flatMap((p) => queryXPathAll(document, p, context));
        const label = nodes(selector.labelPath).map(labelText).join(" ");
        const required = selector.requiredPath ? nodes(selector.requiredPath).length > 0 : undefined;
        return nodes(selector.optionsPath)
          .filter((element) => element.getAttribute("role") === "radio")
          .map((element) => ({
            element: element as HTMLElement,
            label,
            required,
            option: nodes(selector.optionsTextPath, element).map(labelText).join(" "),
          }));
      }),
    );
}

// Whether this page is the site's own "application submitted" page or shows
// its confirmation, as the site's rules describe it. Only something drawn
// counts: a hidden template of the message is not the message.
export function submittedOnPage(): boolean {
  const config = siteConfig();
  return (config?.submittedSuccessPaths || []).some((path) => {
    try {
      return queryXPathAll(document, path).some((element) => (element as HTMLElement).getClientRects?.().length > 0);
    } catch {
      return false;
    }
  });
}

// The jobs a site lists as applications sent (Oracle's My Applications page,
// where it lands after Submit: "Active Job Applications", each row a link to
// its job). The page says nothing else, so only the tab's own job in the
// list says its application went in (background.ts).
export function appliedJobLinks(): string[] {
  return [...document.querySelectorAll<HTMLAnchorElement>(".cs-applications__container-active a.cs-job-info__title[href]")]
    .filter((link) => link.getClientRects().length > 0)
    .map((link) => link.href)
    .slice(0, 100);
}

// A site's own confirmation that no rule knows (an employer:
// "Your application has been submitted successfully." where its form was):
// a short message saying the application went in, on a page that no longer
// holds a form to fill. A form page that mentions applying keeps its boxes,
// so it never reads as this. Only a frame the extension filled may say it
// (background.ts): an employer's page around a framed form has no boxes of
// its own, and its job text may thank applicants.
// TikTok's: "Thanks for your interest in TikTok. We have received your
// resume." on /resume/applied. Jobvite: "Application Sent!" on
// /applyConfirmation.
const confirmationWording =
  /\b(your )?(application|resume|résumé) (has been|was|is|has) (successfully |now )?(submitted|received|sent|been received)\b|\b(your )?application is in(?=\s*(?:[.!]|$))|\bthank you for (applying|your application|submitting)\b|\bapplication (submitted|received|sent)\b|\byou(?: have|'ve) successfully applied\b|\bwe(?: have|'ve) received your (resume|application|submission)\b/i;
export function confirmationInPlace(): boolean {
  const shown = (element: Element) =>
    (element as HTMLElement).getClientRects?.().length > 0 && !element.closest("[hidden],[aria-hidden='true']");
  const boxes = [
    ...document.querySelectorAll(
      'input:not([type="hidden"]):not([type="search"]):not([type="submit"]):not([type="button"]):not([type="checkbox"]):not([type="radio"]),textarea,select',
    ),
  ].filter(shown);
  // A long message is read by its opening sentence: iCIMS' "Your resume was
  // submitted successfully. We appreciate your interest and thank you for
  // applying. In order to ensure delivery …" runs past 200 characters.
  const says = (text: string) => text.length > 0 && (text.length <= 200
    ? confirmationWording.test(text)
    : text.length <= 600 && confirmationWording.test(text.split(/(?<=[.!])\s+/)[0].slice(0, 200)));
  // A value a label names is a field's value, not a message: SuccessFactors'
  // candidate profile lists the applicant's earlier applications, each with
  // "Status" labelling a span "Application Received", and that list once
  // marked the application on the tab submitted when its form was left.
  const labelledValue = (element: Element) =>
    !!element.id && !!document.querySelector(`label[for="${CSS.escape(element.id)}"]`);
  // The page's own title heading saying nothing but that it went in
  // ("Application Received!") is the page's subject, boxes or not: an
  // employer's page a Lever form sent the tab to after Submit also held a
  // newsletter signup (email, ZIP, website), and was never read. A form
  // page's title heading names its job, not its submission.
  if ([...document.querySelectorAll("h1")].some((heading) => {
    const text = (heading.textContent || "").replace(/\s+/g, " ").trim();
    return text.length <= 60 && confirmationWording.test(text) && shown(heading);
  }))
    return true;
  if (boxes.length > 1) return false;
  if ([...document.querySelectorAll("h1,h2,h3,h4,h5,p,[role='status'],[role='alert']")].some((element) =>
    says((element.textContent || "").replace(/\s+/g, " ").trim()) && shown(element)))
    return true;
  // A message box drawn as a plain div or span (iCIMS' green "Your
  // application was submitted successfully. Thank you for applying.",
  // General Dynamics), or as a design system's own element (an
  // <sdf-alert> "Application Submitted!" above a modal that hides the page
  // behind it, the page's own thanks with it): read by its own text, so a
  // block holding a whole posting is never read as one message.
  // (Or in an old <font> inside the box: one employer's iCIMS success message.)
  return [...document.querySelectorAll("*")].filter((element) => /^(div|span|font)$|-/i.test(element.localName)).some((element) => {
    const own = [...element.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.textContent || "").join(" ");
    return says(own.replace(/\s+/g, " ").trim()) && shown(element) && !labelledValue(element);
  });
}

// Repeated sections (education, experience…) the site's config can add rows
// to from Add buttons shown now. A step can hold nothing but those buttons
// (Oracle's "Add Education"), and it is still a step the profile fills.
export function addableCollections(): string[] {
  const config = siteConfig();
  if (!config) return [];
  return config.inputSelectors
    .filter(([, selectors]) =>
      (Array.isArray(selectors) ? selectors : [selectors]).some(
        (selector) =>
          typeof selector === "object" &&
          selector !== null &&
          "addButtonPath" in selector &&
          paths(selector.addButtonPath).some((path) =>
            queryXPathAll(document, path).some((button) => (button as HTMLElement).getClientRects().length > 0),
          ),
      ),
    )
    .map(([key]) => key);
}

// An iCIMS search list in a row no site rule reaches, searched as a rule
// would (see searchListDropdown).
export function searchSiteList(target: Element, values: string[], signal?: AbortSignal) {
  return searchListDropdown(target, values, globals, { signal });
}

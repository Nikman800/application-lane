import { askedPart, citizenWordings, profileStandingValue, questionTopic, standingAnswer } from "./standing";
import {
  canonicalAnswer,
  choiceSynonyms,
  pickOption,
  readOption,
  sameAnswer,
  sameStreet,
  qualifiedBinarySentences,
} from "./answers";
import {
  internshipTitle,
  legalDetailChoices,
  normalize,
  usOrUnset,
  sensitiveQuestion,
  type Field,
  type Profile,
  type Proposal,
} from "./model";
import { legalQuestion, startDateMonth } from "./questions";
import { degreeAliases, degreeLevel, expectedGraduation, graduated, highestRow, latestRow, levelRank, studying, thisMonth as currentMonth } from "./education";
import { localDate, MONTH_NAMES, writtenDate } from "./dates";
import { schoolNames } from "./schools";
import { currencyListNames, salaryAnswer } from "./salary";
import { dialCodes, dialCountry, splitPhone } from "./phone";
import { isFluent, levelChoices, profileLanguages } from "./languages";
import { accommodationNeedQuestion, profileFactAnswer, profileFactQuestion } from "./profile-facts";
import globals from "../engine/config/globals.json" with { type: "json" };
import { countriesNamed, countryCode, countryNamesOf, findRegion, placeCountry, regionsOf, type Geography } from "./geography";
import { askedCountry, authorizationAnswer, authorizationEntry, citizenOf, citizenshipsOf, jobCountry, usCitizen, usPerson, workAuthorizations } from "./authorization";

const geography = globals as Geography;

const months = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
// The listed span holding a month: "October - December 2027" for December
// 2027 (one employer's Oracle form lists graduation by quarter).
function monthSpan(options: string[], year: string, month: number): string | undefined {
  const index = (name: string) => months.findIndex((full) => full.toLowerCase().startsWith(name.toLowerCase().slice(0, 3))) + 1;
  return options.find((option) => {
    const span = option.trim().match(/^([a-z]{3,})\.?(?:\s+(\d{4}))?\s*(?:[-–—]|to)\s*([a-z]{3,})\.?\s+(\d{4})$/i);
    if (!span) return false;
    const from = index(span[1]);
    const to = index(span[3]);
    const fromYear = span[2] || (from <= to ? span[4] : String(Number(span[4]) - 1));
    if (!from || !to) return false;
    const wanted = Number(year) * 12 + month;
    return wanted >= Number(fromYear) * 12 + from && wanted <= Number(span[4]) * 12 + to;
  });
}
function dateAnswer(
  date: string,
  label: string,
  field: Field,
  profile: Profile,
): string | undefined {
  const match = date.match(/^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/);
  if (!match) return;
  if (/\byear\b/.test(label) && !/\bmonth\b/.test(label)) return match[1];
  if (/\bmonth\b/.test(label) && !/\byear\b/.test(label)) {
    const n = Number(match[2]);
    if (!n || n > 12) return;
    const candidates = [
      months[n - 1],
      months[n - 1].slice(0, 3),
      String(n),
      match[2],
    ];
    if (field.options.length)
      return field.options.find((o) =>
        candidates.some((c) => normalize(c) === normalize(o)),
      );
    return field.kind === "combobox" ? months[n - 1] : match[2];
  }
  if (/\bday\b/.test(label)) {
    if (!match[3]) return;
    // Day lists are usually "1".."31"; match either spelling.
    return (
      field.options.find((o) => /^\d{1,2}$/.test(o.trim()) && Number(o) === Number(match[3])) ||
      match[3]
    );
  }
  if (field.kind === "date" && !match[3]) return;
  if (field.kind === "date") return date;
  // A date typed into a text box is written as the field shows, else in the
  // applicant's format: SuccessFactors' rows got "" where they
  // wanted MM/DD/YYYY. A year alone
  // is the year.
  if (!match[2]) return date;
  return writtenDate(date, field, profile);
}

// "Address line 2", "Home address line two", "Street address 2".
// (Oracle's "Apt/Flat#" is the same box: "apt flat".)
// Oracle writes them joined: "Address1", "Address2".
const secondAddressLine = /^(street |mailing |home )?address( line)? ?(2|two)$|^(apt|apartment|flat|suite|unit)( (apt|apartment|flat|suite|unit|number|no))*$/;
const firstAddressLine = /^(street |mailing |home )?address( line)?( ?1| one)?$/;
// "Country", or asked as a question: Amazon's "What country/region are you
// currently located?".
// Avature's address block names it "Jurisdiction/Country".
const countryLabel = /^(jurisdiction (or )?)?country( (or )?region)?( of (residence|residency))?$|^(what|which) country( region)? (are|do) you( currently)? (located|based|live|reside)( in)?$/;


// Exact school-name prompts observed in real forms. Dates, GPA, status,
// family education and university email ask for different facts.
const schoolNamePrompts = new Set([
  "college university", "current university",
  "please select your current or most recent university",
  "which university will you graduate from",
  "please include the university you are currently enrolled in",
  "which institution do you currently attend have most recently attended",
  "which institution do you currently or most recently attend",
  "which university are you currently attending",
  "please re confirm the university you currently attend",
  "which school are you currently attending",
  "what college university are currently enrolled",
  "which college or university do you currently attend",
  "what is the name of your university",
  "which university do did you attend",
  "what university do you currently attend",
  "what college university did you attend",
  "what school do you currently attend",
  "what school are you currently attending",
]);
const schoolNameQuestion = (label: string) => {
  const question = normalize(label.split("?")[0]);
  // "College or University" (one employer's JazzHR form).
  // "School/Institution Name", "Current School/Institution Name" (iCIMS).
  return /^(current )?(school|university|college|institution)( (or )?(school|university|college|institution))?( name)?$/.test(question) || schoolNamePrompts.has(question);
};

// "State", "Province", "State/Province/Parish" (SuccessFactors),
// "State / District", "State / Province / Region".
const stateLabel = /^(state|province)( (or|and|\/)? ?(province|state|district|territory|region|parish))*$/;
// A row's own state, named for what it belongs to: Oracle's separate
// Experience region asks "Employer State or Province".
const placeStateLabel = /^((employer|company|school|university|college|institution)( s)? )(state|province)( (or|and)? ?(province|state|district|territory|region|parish))*$/;

const citizenAuthorizationQuestion = /^are you currently authorized to work for any employer in the (united states|us|u s)$/;
const [citizenAuthorizationOption, visaAuthorizationOption] = qualifiedBinarySentences.workAuthorization;
const futureSponsorshipQuestion = /^(do|will) you now or in the future require sponsorship(?: for employment visa status)?(?: to work in the (?:united states|us|u s))?$/;
const [completeFutureNo, partialFutureNo, visaTransferYes, newSponsorshipYes] = qualifiedBinarySentences.sponsorship;

// A saved binary answer confirms the question, not every assertion in a
// longer option. These observed sentence families need the fact checks below.
function qualifiedBinaryField(field: Field): "workAuthorization" | "sponsorship" | undefined {
  const has = (choices: readonly string[]) => field.options.some(option => choices.some(choice => normalize(choice) === normalize(option)));
  if (has([citizenAuthorizationOption, visaAuthorizationOption])) return "workAuthorization";
  if (has([completeFutureNo, partialFutureNo, visaTransferYes, newSponsorshipYes])) return "sponsorship";
}

export function deterministicAnswer(
  field: Field,
  profile: Profile,
): string | undefined {
  // A school block's controls numbered by block ("Name School 1", "Major 1"
  // in iCIMS iForms' second block) ask what the first block's do.
  const label = normalize(field.label).replace(
    /education/.test(normalize(field.section || "")) && field.index ? new RegExp(` ${field.index}$`) : /$^/, "");
  if (
    // (A "Middle initial" is part of the name, not an initialled consent.)
    /password|captcha|one time|verification code|\bsign(?:ature|ing)?\b|(?<!\bmiddle (name )?)\binitial(?:s| each)?\b|\bconsent\b|\bagree\b|\bcertif\w*|\bi (?:understand|authorize|hereby)\b/.test(
      label,
    )
  )
    return;
  const saved = profile.answers.filter((a) => normalize(a.question) === label);
  if (saved.length) {
    if (profileStandingValue(field, profile)) return;
    if (!saved.every((a) => normalize(a.answer) === normalize(saved[0].answer))) return;
    if (/^(yes|no)$/.test(normalize(saved[0].answer)) && qualifiedBinaryField(field)) return;
    return saved[0].answer;
  }
  // One saved education row says nothing about earlier study. Multiple rows
  // establish a previous education without inventing a negative answer.
  if (/^do you have any previous university education$/.test(label))
    return profile.education.length > 1 ? "Yes" : undefined;
  if (
    sensitiveQuestion.test(label) ||
    /password|captcha|one time|verification code|signature/.test(label)
  )
    return;
  const section = normalize(field.section || "");
  // Apple's Additional Files & Links: the résumé uploaded there is a
  // "Resume" in the Category beside its name (a link's list has no such choice).
  if (label === "category" && field.kind === "select" && /\bfiles\b.*\blinks\b/.test(section) && !field.value) {
    const resume = field.options.find((option) => /^resume$/i.test(option.trim()));
    if (resume) return resume;
  }
  // A skill-proficiency gauge (Apple's "<Skill> Skill Proficiency Levels", options
  // "1-Beginner" to "5-Expert") is optional: answered only when the applicant
  // has switched filling levels on and gave this skill a level, else left.
  if (field.kind === "radio" && /\bskill proficiency levels?\b/.test(`${normalize(field.question || "")} ${section}`)) {
    const level = skillLevel(profile, field.label);
    return level ? field.options.find((option) => new RegExp(`^\\s*${level}\\b`).test(option)) : undefined;
  }
  if (!/work|employment|experience/.test(section)) {
    const row = educationRowFor(profile, section, field.index);
    if (schoolNameQuestion(field.label)) return row?.organization;
    if (/^degree$/.test(label)) return row?.title;
    if (/^(major|discipline|field of study)$/.test(label)) return row?.fieldOfStudy;
  }
  if (/work|employment|experience|education/.test(section)) {
    const row = /education/.test(section) ? educationRowFor(profile, section, field.index) : profile.work[field.index || 0];
    if (!row) return;
    if (
      /^(company|employer|organization|school|university|institution)( name| dropdown)?$|^company (organization|name organization)$|^name of (the |your )?(company|employer|organization|school|university|college|institution)$|^graduate (school|university)$|^name school$/.test(
        label,
      ) || (/education/.test(section) && schoolNameQuestion(field.label))
    )
      return row.organization;
    // iCIMS: "Type of Degree (High School/GED/Bachelor/etc.)".
    // SuccessFactors: "Level (High School,College, University, Other)" over a
    // list of degrees (Bachelor's Degree, Master's Degree, ...), read only when
    // opened: a degree, though its label names kinds of school.
    if (/^(job )?title$|^position$|^degree( dropdown)?$/.test(label) || (/education/.test(section) && (/^type of degree\b/.test(label) || /^level (high school|college|university)\b/.test(label)))) {
      // A list naming each degree with its abbreviation ("Master of Science
      // (M.S.)", beside "Masters of Criminal Justice (M.C.J.)"): the one whose
      // name is the saved degree's. "Masters of Science" matched none and was
      // left to the AI step.
      if (/education/.test(section) && field.options.length && row.title) {
        const names = new Set(degreeAliases(row.title).map(normalize));
        const named = field.options.filter((option) => names.has(normalize(option.replace(/\s*\([^)]*\)\s*$/, ""))));
        if (named.length === 1) return named[0];
      }
      return row.title;
    }
    if (/^(major|discipline|field of study)( dropdown)?$|^major area of study$/.test(label))
      return row.fieldOfStudy;
    if (/^(start|from)( date)?( month| day| year)?$/.test(label))
      return dateAnswer(row.startDate, label, field, profile);
    // A job still held, in a month range whose picker offers Present
    // (TikTok's, the only one that says it takes "YYYY-MM"): Present. Not
    // for a row saved as not current, whose end is only unknown.
    if (/^end date$/.test(label) && !/education/.test(section) && field.format === "YYYY-MM" && row.organization && !row.endDate && row.current !== false)
      return "Present";
    if (/^(end|to)( date)?( month| day| year)?$/.test(label))
      return dateAnswer(row.endDate, label, field, profile);
    // iCIMS iForms: "Date of Graduation" in Month, Day and Year parts.
    if (/education/.test(section) && /^date of graduation( month| day| year)$/.test(label))
      return dateAnswer(row.endDate, label, field, profile);
    // A job without an end date is the one held now: Greenhouse's "Current
    // role" box.
    if (!/education/.test(section) &&
        /^(current (role|job|position|employer)|i currently work here|currently (work|working) here|i am currently working (here|in this role))$/.test(label))
      return row.current !== undefined ? (row.current ? "Yes" : "No") : row.endDate ? "No" : "Yes";
    // Graduated only when the end date has passed; an ongoing or future end
    // date is an expected graduation, not a completed one.
    // A row with neither an end date nor "still studying" says nothing.
    if (/^(did you graduate|graduated|graduated completed|have you graduated|completed)$/.test(label)) {
      // Apple's Graduated/Completed has a choice of its own for a school
      // still attended.
      const notYet = field.options.find((option) => /^still attending$/i.test(option.trim())) || "No";
      if (row.current) return notYet;
      if (!/^\d{4}-\d{2}/.test(row.endDate)) return;
      return row.endDate.slice(0, 7) <= currentMonth() ? "Yes" : notYet;
    }
    // A form that asks a row's whole span in one box: "Dates of Employment"
    // (MM/YYYY - MM/YYYY, "Present" for the job held now), a school's "Years
    // Attended" (2025 - 2027) and its "Number of Years Attended".
    if (/^dates of (employment|attendance)$/.test(label)) {
      const from = row.startDate.match(/^(\d{4})-(\d{2})/);
      if (!from) return;
      const to = row.endDate.match(/^(\d{4})-(\d{2})/);
      return `${from[2]}/${from[1]} - ${row.current || !to ? "Present" : `${to[2]}/${to[1]}`}`;
    }
    if (/^years attended$/.test(label)) {
      const from = row.startDate.match(/^(\d{4})/);
      if (!from) return;
      const to = row.endDate.match(/^(\d{4})/);
      return to && !row.current ? `${from[1]} - ${to[1]}` : `${from[1]} - Present`;
    }
    if (/^number of years (attended|of attendance)$/.test(label)) {
      const from = row.startDate.match(/^(\d{4})-(\d{2})/);
      if (!from) return;
      const to = row.endDate.match(/^(\d{4})-(\d{2})/) || currentMonth().match(/^(\d{4})-(\d{2})/)!;
      const months = (Number(to[1]) - Number(from[1])) * 12 + Number(to[2]) - Number(from[2]);
      return months >= 0 ? String(Math.round(months / 12)) : undefined;
    }
    if (/^location$/.test(label)) return row.location;
    // The row's own address, where one is saved. A row without it says
    // nothing: the applicant's home address is never an employer's.
    if (/^(street |company |employer )?address( line)?( 1| one)?$/.test(label)) return row.address || undefined;
    if (/^((employer|company) )?city$/.test(label)) return row.city || (row.location.includes(",") ? row.location.split(",")[0].trim() : undefined);
    if (/^((employer|company) )?(state|province|state province|state or province)$/.test(label)) return row.state || row.location.split(",")[1]?.trim() || undefined;
    if (/^((employer|company) )?county$/.test(label)) return row.county || undefined;
    if (/^((employer|company) )?(zip|postal)( code)?$/.test(label)) return row.postalCode || undefined;
    if (/^((employer|company) )?country$/.test(label)) return row.country || undefined;
    if (/^reason for leaving$/.test(label)) return row.reasonForLeaving || undefined;
    // "Degree Conferred" / "Degree Received" is a date (an employer:
    // the model put "Bachelors of Science" there): when a finished degree was
    // awarded. One still in progress has not been received, but it will be
    // conferred on its expected date: a form asking both wants that there
    // (the applicant's reading).
    if (/^(degree|diploma) (conferred|received|awarded)( date)?$|^date (of )?(degree )?(conferred|received|awarded)$/.test(label)) {
      const end = row.endDate.match(/^(\d{4})-(\d{2})(?:-(\d{2}))?$/);
      if (!end) return;
      if (row.endDate.slice(0, 7) > currentMonth() && /\breceived\b/.test(label)) return;
      return writtenDate(row.endDate, field, profile);
    }
    // Or as SuccessFactors names it, "Summary of Work Performed": its
    // resume parser's own summary was kept over the profile's (Fabrikam).
    if (/^(description|responsibilities|details|(job |role |position )?(description|summary)|duties|(duties|key responsibilities)( and (responsibilities|achievements))?|summary of (work|duties|responsibilities)( performed)?|work (performed|summary))$/.test(label))
      return row.details;
    return;
  }
  const keys: [RegExp, keyof Profile][] = [
    [/^(first|given) name$|^legal first name$/, "firstName"],
    [/^(last|family|sur) ?name$|^legal last name$/, "lastName"],
    [preferredNameLabel, "preferredName"],
    // UKG Pro's name row labels it "Middle", between First and Last.
    [/^middle$|^(legal )?middle name(?: please leave (?:it |this )?blank if you (?:do not|don t) have (?:a|one)(?: middle name)?)?$/, "middleName"],
    // The profile keeps one last name: the one the applicant goes by too.
    [/^preferred (last|family|sur) ?name$/, "lastName"],
    [/^e ?mail( address)?$|^what is your (personal |preferred |primary |best |current )?e ?mail( address)?$/, "email"],
    // The address typed twice (SuccessFactors' "Retype Email Address").
    [/^(re ?type|confirm|verify|re ?enter|repeat)( your)? e ?mail( address)?$|^e ?mail( address)? (confirmation|again)$/, "email"],
    // (The national number: the country code is asked apart, or is the
    // profile's phoneCountryCode.)
    [/^((home|cell|cellular|mobile|primary|preferred) )?(phone|mobile|telephone)( number)?$/, "phone"],
    // "What is your phone number?" (Workday), "Daytime Phone" (Taleo).
    [/^what is your ((home|cell|cellular|mobile|primary|daytime|contact) )?(phone|mobile|telephone)( number)?$|^(daytime|day time) (phone|telephone)( number)?$/, "phone"],
    // Also "City/Town" (Apple's profile step).
    [/^(city|current city|location city|current location)$|^(city|town)( ?\/? ?(or )?(city|town))?$/, "city"],
    [/^where (do you( currently)? live|are you( currently)? (located|based))$|^(what|which) city do you( currently)? live in$/, "city"],
    // "State / District", "State / Province / Region".
    [stateLabel, "state"],
    // "Please list the state that you permanently reside in", "What state do
    // you live in?" (not "the United States": no state named before the verb).
    [/^(please )?((list|enter|provide|select|tell us|indicate) )?(what|which|the) state (do |that |in which )?you (currently |permanently |presently )*(reside|live)( in)?$/, "state"],
    [countryLabel, "country"],
    [/^county( of residence)?$/, "county"],
    // ("Address 1" on UKG Pro's contact form; "Street Name" alone, no house
    // number box beside it, on one employer's form.)
    [/^(street |mailing |home )?address( line)?( 1| one)?$|^street( name)?$/, "address"],
    [secondAddressLine, "addressLine2"],
    // One name or two: "Zip", "Postal code", "Postcode/ZIP".
    [/^((zip ?code|zip|postal|post ?code)( code)? ?){1,2}$|^please enter the zip code of your primary residence in the united states$|^please provide your post code zip code$|^what is your (home |mailing |residential )?(zip|postal|post)( ?code)?( code)?$/, "postalCode"],
    // Also asked as a request, instructions after it: "Please provide your
    // LinkedIn Profile url. Instruction: Navigate to…" (one employer's Workday).
    [/^linkedin( profile| url| profile url)?$|^(please )?((provide|enter|share|add|paste|include) )?(your )?linkedin( profile)?( page)?( url| link| address)\b|^(please )?(enter|provide) only the url (to|of) your linkedin( profile)?\b|^what is your linkedin( profile)?( url| link| address)?$/, "linkedin"],
    // Also asked as a question: "What is your personal website URL?" (SmartRecruiters).
    [/^(website|portfolio|personal website|other website)( url)?$|^what is your (personal )?(website|portfolio)( url| link| address)?$/, "website"],
    [/^github( profile| url| profile url)?$|^(please )?((provide|enter|share|add|paste|include) )?(your )?github( profile)?( page)?( url| link| address)\b/, "github"],
    [/^current (company|employer)$/, "currentCompany"],
  ];
  // A legal name is the whole one, middle name included: "Full legal name",
  // "Legal name", also as a sentence ("Please state your full legal name:",
  // Lever). Without a saved middle name it is the first and last name.
  const legal = [profile.firstName, profile.middleName, profile.lastName].filter(Boolean).join(" ").trim();
  if (
    /^(full legal|legal full|legal) name$/.test(label) ||
    /^(please )?((state|enter|provide|type|write|print|confirm|list) )?(your )?(full legal|legal full|legal) name$/.test(label) ||
    // As a question: "What is your Legal Name?".
    /^what is your (full legal|legal full|legal) name$/.test(label)
  )
    return legal;
  if (/^middle (initial|name initial)$/.test(label))
    return profile.middleName?.trim().charAt(0).toUpperCase() || undefined;
  // "First & Last Name" (SuccessFactors' e-signature) reads "first last name".
  if (
    /^(full|legal|your) name$|^name$|^legal full name$|^first (and )?last name$/.test(label) ||
    /^(please )?((state|enter|provide|type|write|print|confirm|list) )?(your )?(full legal|legal full|full|legal) name$/.test(label)
  )
    return `${profile.firstName} ${profile.lastName}`.trim();
  // Oracle asks for a "Preferred Full Name": the name the applicant goes by,
  // with their last name.
  if (/^preferred full name$/.test(label))
    return `${profile.preferredName || profile.firstName} ${profile.lastName}`.trim();
  if (
    /^(home|mailing) address$/.test(label) &&
    field.kind === "textarea" &&
    profile.address
  )
    return [
      profile.address,
      [profile.city, profile.state, profile.postalCode]
        .filter(Boolean)
        .join(", "),
      profile.country,
    ]
      .filter(Boolean)
      .join("\n");
  if (preferredNameLabel.test(label))
    return profile.preferredName || profile.firstName || undefined;
  // A saved LinkedIn address answers "Do you have a LinkedIn profile?" Yes;
  // without one the applicant is left to say (they may have one unsaved).
  if (/^do you have an? linkedin( profile| account| page)?$/.test(label))
    return profile.linkedin?.trim() ? "Yes" : undefined;
  // "Physical Address" in one box: the street and where it is. Also asked
  // "What is your physical address?" (it was left to the AI step).
  if (/^(what is your )?(physical|residential) address$/.test(label) && /^(text|textarea)$/.test(field.kind) && !field.options.length && profile.address?.trim())
    return [profile.address, profile.city, [profile.state, profile.postalCode].filter(Boolean).join(" ")].map((part) => (part || "").trim()).filter(Boolean).join(", ");
  // Workday's box that shows the preferred-name fields: ticked only for a
  // name that differs from the first one. The model ticked it from a saved
  // preferred name equal to the first name, and
  // the box stayed ticked through refills for want of an answer to give.
  if (/^(checkbox|radio|select|combobox)$/.test(field.kind) && /^i have a preferred name$/.test(label))
    return profile.preferredName?.trim() && normalize(profile.preferredName) !== normalize(profile.firstName) ? "Yes" : "No";
  // An area code asked apart from the number (SuccessFactors' "Home/Area
  // Code"): a North American number's first three digits. Others have none
  // to tell apart.
  const phone = phoneParts(profile);
  if (/^((home|cell|mobile|phone) )?area code$/.test(label)) {
    const digits = phone.national.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
    const northAmerican = phone.code ? phone.code === "+1" : usOrUnset(profile.country) || /^(ca|canada)$/.test(normalize(profile.country));
    return /^[2-9]\d{9}$/.test(digits) && northAmerican ? digits.slice(0, 3) : undefined;
  }
  // The phone number's country, apart from the number: a code ("+44") or a
  // country list ("United Kingdom (+44)"). The code's country when one is
  // saved, else where the applicant lives.
  if (phoneCodeQuestion.test(label)) {
    const residence = countryCode(geography, profile.country);
    const country = dialCountry(phone.code, residence) || residence;
    const code = phone.code || (country ? dialCodes[country] : undefined);
    if (!code) return;
    const name = country ? countryNamesOf(geography, country)[0] : undefined;
    if (field.options.length || /combobox|listbox|select/.test(field.kind))
      return name || undefined;
    return code;
  }
  // iCIMS' "Phones (1)" section names its box only "Number", beside a Type list.
  if (label === "number" && /^(text|tel)$/.test(field.kind) && /^(phones?|phone numbers?)( \d+)?$/.test(section))
    return phone.national || undefined;
  // "Middle Name (Optional)": the same box, its note dropped.
  const bare = label.replace(/ optional$/, "");
  for (const [pattern, key] of keys)
    if (pattern.test(bare)) {
      const value = key === "phone" ? phone.national : String(profile[key] || "");
      if (!value) return undefined;
      return ["linkedin", "website", "github"].includes(key) ? fullURL(value) : value;
    }
}

type Answer = Pick<Proposal, "value" | "choices" | "decline" | "numeric" | "scale">;

// A question for the phone number's country code, apart from the number.
// States made from another state since lists were drawn, and the state an
// older list holds them under.
const formerRegions: Record<string, string> = {
  telangana: "Andhra Pradesh",
  ladakh: "Jammu and Kashmir",
};

const phoneCodeQuestion = /^(phone |mobile |telephone )?(country|dial(l?ing)?|calling) code$|^(phone|mobile|telephone) (country|prefix)( code)?$|^country( region)?( phone)? code$/;

// The phone's country code and national number; an older profile kept the
// code in the number.
function phoneParts(profile: Profile): { code?: string; national: string } {
  if (profile.phoneCountryCode) return { code: profile.phoneCountryCode, national: profile.phone };
  return splitPhone(profile.phone || "");
}

// A box that takes only a number: a number input, or one whose label says
// so ("numbers only", "no commas or currency symbols").
export const numberOnly = (field: Pick<Field, "kind" | "label">) =>
  field.kind === "number" || /\b(numbers? only|numeric( only| value)?|digits only|whole numbers?|no (commas|symbols|currency)|without (commas|symbols|currency))\b/.test(normalize(field.label));

// Profile links are often saved without a scheme ("github.com/name"); URL
// fields commonly reject that.
const fullURL = (value: string) =>
  /^[a-z][a-z0-9+.-]*:\/\//i.test(value) || !/^[\w-]+(\.[\w-]+)+(\/|$)/.test(value)
    ? value
    : `https://${value}`;

// Shorter forms of a long school or program name, most specific first:
// "M.S. Data Science, Statistics & Engineering (Applied Systems)"
// gives "Data Science", "Statistics", "Engineering"; "Pennsylvania
// State University, University Park" gives "Pennsylvania State
// University". Pickers list short canonical names and search poorly on long
// ones.
// Every name the site rules know for a country, the given one first.
export function countryNames(country: string): string[] {
  return [...new Set([country, ...countryNamesOf(geography, country)])];
}

export function nameVariants(value: string): string[] {
  const plain = value.replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
  const subject = plain
    .replace(
      /^(?:(?:m|b|a)\.?\s?(?:s|a|sc|eng|fa|ba)\.?|ph\.?\s?d\.?|mba|(?:master|bachelor|associate)'?s?(?:\s+of\s+(?:science|arts|engineering|fine arts|business administration))?)\s+(?:(?:in|of)\s+)?/i,
      "",
    )
    .trim();
  const parts = subject
    .split(/\s*(?:,|&|;|\/|\s-\s|\s–\s|\band\b)\s*/i)
    .map((part) => part.trim())
    .filter((part) => part.length > 2);
  return [
    ...new Set([plain, subject, plain.split(",")[0].trim(), ...parts]),
  ].filter((variant) => variant && variant !== value);
}

// Ways a list may name the applicant's school: its shorter forms, and, for a
// list that names each campus ("University of Michigan - Dearborn"), the one
// in the city the profile gives for it; and its other names ("Virginia Tech"
// for Virginia Polytechnic Institute and State University, "The Ohio State
// University", "Purdue University-Main Campus"). Another campus is another
// option and is never chosen in its place.
function schoolChoices(row: { organization: string; location?: string; state?: string }): string[] {
  const city = (row.location || "").split(",")[0].trim();
  // A list that names a school with its state ("Example State University -
  // Arizona", Oracle's School list).
  const place = (row.state || (row.location || "").split(",").at(-1) || "").trim();
  const region = place ? findRegion(geography, place, undefined) : undefined;
  const withState = region ? [...new Set([...region.names, region.code])].flatMap((state) => [`${row.organization} - ${state}`, `${row.organization}, ${state}`]) : [];
  // A list that shortens "University" and names the whole system
  // (SuccessFactors' "MICHIGAN STATE UNIV (ALL CAMPUSES)" style, a report).
  const univ = /\bUniversity\b/.test(row.organization) ? row.organization.replace(/\bUniversity\b/, "Univ") : undefined;
  const shortened = univ ? [univ, `${univ} (All Campuses)`, `${row.organization} (All Campuses)`] : [];
  return [...new Set([...nameVariants(row.organization), ...schoolNames(row.organization), ...(city ? [`${row.organization} ${city}`, `${row.organization} ${city} Campus`] : []), ...withState, ...shortened])];
}

// Profile answers whose portal wording varies: range dropdowns ("3.5 - 3.74"),
// "None" for zero, and demographic options with site-specific phrasing.
// A yes/no work-authorization or sponsorship question the profile answers,
// asked of a normalized label. "Do you require work authorization?" asks
// about sponsorship, and "able to work without sponsorship" asks the
// opposite of "will you require sponsorship". Which country it is about is
// authorization.ts's to tell; two questions in one are left to the applicant.
function screeningQuestion(
  label: string,
): { field: "workAuthorization" | "sponsorship"; invert: boolean } | undefined {
  // What an authorization rests on ("Is your current U.S. work authorization
  // based on your status as a spouse of an H-1B… visa holder? … H-4, L-2…",
  // a Workday questionnaire) is not whether one has it: that was answered
  // Yes from the applicant's authorization. A spouse named only in an
  // example ("…an EAD that is tied to a nonimmigrant visa (e.g., for you or
  // your spouse)…" in a sponsorship question) is still the sponsorship question.
  if (/\b(based on|derived from|by virtue of|through) (your |a |an )?(status|spouse|spousal|dependent|parent|family)\b|\b(hold|have|on) (an? )?(h 4|l 2|spousal|dependent)\b/.test(label)) return;
  const authorized =
    /\b(authorized|authorised|eligible|permitted|entitled|legally able|legally allowed)\b( \w+){0,2} to work\b|\bright to work\b|\bwork authori[sz]ation\b|\b(legal )?authori[sz]ation to work\b/.test(label) ||
    // "Are you legally eligible for employment in this country? Proof of
    // eligibility will be required upon employment." (ADP)
    /\b(legally )?(eligible|authori[sz]ed|authorised|permitted) for employment\b/.test(label);
  // "Are you legally authorized to work in the United States? In other
  // words, do you currently hold or can you obtain valid US work
  // authorization…" asks whether the applicant may work, not for sponsorship
  // (Oracle).
  const mayObtain = /\b(authorized|authorised|eligible|permitted|entitled)\b( \w+){0,2} to work\b/.test(label) &&
    /\b(can|could|able to) (you )?obtain\b/.test(label) && !/\b(require|requires|need|needs)\b/.test(label);
  const sponsorship =
    /\bsponsor/.test(label) || (/\b(require|requires|need|needs|obtain)\b/.test(label) && /\b(authoriz|authoris|visa)/.test(label) && !mayObtain) ||
    // "…ask an employer to commence an immigration case in order to
    // employ you? (e.g. H-1B…)" (SuccessFactors).
    /\b(commence|file|start|begin|open)\b( \w+){0,2} immigration (case|petition)/.test(label) ||
    // "…will/might you need [the employer] to file an H-1B transfer (or other
    // status) OR register you in the H-1B lottery to work in the U.S.?"
    // (iCIMS): a visa the employer files is sponsorship.
    /\b(file|submit)\b( \w+){0,3} h ?1 ?b\b|\bh ?1 ?b (lottery|cap|registration|transfer|petition)\b/.test(label) ||
    // "Now or in the future will you need immigration assistance?"
    // (Greenhouse) was left unanswered.
    /\b(need|needs|require|requires)\b( \w+){0,2} (immigration|visa) (assistance|support|help)\b/.test(label);
  if (sponsorship) {
    const without = /\bwithout\b/.test(label);
    // "Are you authorized to work here, and will you need sponsorship?" asks
    // two things; "sponsorship for work authorization" (the noun) asks one.
    const asksBoth =
      /\b(authorized|authorised|eligible|permitted|entitled)\b( \w+){0,2} to work\b/.test(label) &&
      /\b(and|or)\b.*\bsponsor|\bsponsor.*\b(and|or)\b.*\bto work\b/.test(label);
    if (asksBoth && !without) return;
    return { field: "sponsorship", invert: without };
  }
  if (authorized) return { field: "workAuthorization", invert: false };
  // "Do you have any legal restrictions to working in the country where
  // this position is located?": authorization asked the other way round
  // (Litware's iCIMS form).
  if (/\b(legal )?restrictions? (to|on) (your )?(working|work)\b/.test(label)) return { field: "workAuthorization", invert: true };
}


// The education row a question names by its level: "Name of the School:
// Undergraduate Degree", "Field of Study: Graduate/MBA/PhD Degree"
// (JazzHR), or the highest degree, held or still in progress. Undefined
// when no row, or more than one, is at that level.
function rowAtLevel(profile: Profile, asked: "undergraduate" | "graduate" | "highest", pursuing = true) {
  const thisMonth = currentMonth();
  const rows = profile.education.filter((row) => degreeLevel(row.title) && (pursuing || (/^\d{4}-\d{2}/.test(row.endDate) && row.endDate.slice(0, 7) <= thisMonth)));
  const top = Math.max(0, ...rows.map((row) => levelRank[degreeLevel(row.title)]));
  const matching = rows.filter((row) => {
    const rank = levelRank[degreeLevel(row.title)];
    return asked === "highest" ? rank === top : asked === "graduate" ? rank >= 3 : rank === 2;
  });
  return matching.length === 1 ? matching[0] : undefined;
}

// The education row of a section: by its number, or, for a form that titles
// its schools "Undergraduate Education" and "Graduate Education" (Jobvite's
// University and Graduate School boxes), by the level of the degree.
function educationRowFor(profile: Profile, section: string, index = 0) {
  const level = section.match(/^(undergraduate|graduate) education$/);
  return level ? rowAtLevel(profile, level[1] as "undergraduate" | "graduate") : profile.education[index];
}

const plainAnswer = (text: string | undefined): "Yes" | "No" | undefined =>
  /^\s*yes\b/i.test(text || "") ? "Yes" : /^\s*no\b/i.test(text || "") ? "No" : undefined;

// A question whether the applicant's gender differs from the one assigned at
// birth: the saved transgender answer, not the gender topic of the
// demographic rule (Tailspin).
const genderAtBirth = /\bgender\b.*\b(different|differs?|not the same)\b.*\b(assigned|sex)\b.*\bbirth\b|\b(assigned|sex)\b.*\bbirth\b.*\b(different|differs?)\b.*\bgender\b/;

// What profileAnswer's parts share: the field and profile, and what the
// first rules read from them.
type AnswerContext = {
  field: Field;
  profile: Profile;
  label: string;
  qualified: ReturnType<typeof qualifiedBinaryField>;
  saved: Profile["answers"];
  immigration: string;
  asked: string;
  educationRow: Profile["education"][number] | undefined;
};
// A part of profileAnswer none of whose rules asks the field.
const NEXT = Symbol("next rule");
// "Preferred First Name", or with the form's hint after it (Greenhouse's
// "Preferred First Name: Enter the name you go by—even if it's your legal
// name.", left to the AI step).
const preferredNameLabel = /^preferred( first)? name(?: (?:enter|please|the name|if|this|what|how|leave)\b.*)?$/;

// "Are you currently pursuing a bachelor's or master's degree in Data Science,
// Computer Science, … or a related technical field, with an anticipated
// graduation date of Spring 2028 or earlier?": a Yes/No asked of the degree
// under way. Yes when a school row still under way is at a level the question
// names, in a field it names, and ends by its deadline; No with none under
// way; a field it does not name is left (a "related" field is the
// applicant's to judge).
// "What is your level of proficiency with developing software in C and
// C++?" over a list of levels in words (No experience, Basic, Intermediate,
// Advanced, Expert): the saved levels (1 to 5) of the skills it names, the
// lowest of them, when filling levels is switched on and each has one.
const levelWords: RegExp[] = [/\b(beginner|novice|basic)\b/, /\b(basic|beginner|novice|familiar)\b/, /\b(intermediate|proficient|competent)\b/, /\badvanced\b/, /\bexpert\b/];
function namedSkillLevel(field: Field, label: string, profile: Profile): string | undefined {
  if (!field.options.length || !profile.fillSkillLevels) return;
  const asked = label.match(/^what is your (?:level of )?proficiency (?:with|in) (?:developing software in |programming in |using )?(.+)$/);
  if (!asked) return;
  const names = field.label.replace(/^.*\b(?:in|with|using)\s+/i, "").replace(/[?*\s]+$/, "").split(/\s*(?:,|\/|\band\b|&)\s*/).filter(Boolean);
  if (!names.length || names.length > 4) return;
  const levels = names.map((name) => skillLevel(profile, name));
  if (levels.some((level) => !level)) return;
  const level = Math.min(...(levels as number[]));
  const options = field.options.filter((option) => levelWords[level - 1].test(normalize(option)));
  return options.length === 1 ? options[0] : undefined;
}
const seasonEnd: Record<string, number> = { spring: 6, summer: 8, fall: 12, autumn: 12 };
function pursuingByDeadline(label: string, profile: Profile): string | undefined {
  const asked = label.match(/^are you (?:currently )?(?:pursuing|enrolled in|working toward|studying for)\b(.*)\b(?:graduation|completion) date (?:of|in|by) (?:the )?(spring|summer|fall|autumn|january|february|march|april|may|june|july|august|september|october|november|december) (?:of )?(\d{4}) or (?:earlier|before|sooner)$/);
  if (!asked) return;
  const [, degree, season, year] = asked;
  const month = seasonEnd[season] ?? months.findIndex((name) => normalize(name) === season) + 1;
  if (!month) return;
  const deadline = `${year}-${String(month).padStart(2, "0")}`;
  const under = profile.education.filter((row) => studying(row));
  if (!under.length) return profile.education.length ? "No" : undefined;
  const levels = [/\bbachelor/.test(degree) && 2, /\bmaster/.test(degree) && 3, /\b(phd|doctor)/.test(degree) && 4].filter(Boolean);
  const fits = under.some((row) => {
    const field = normalize(row.fieldOfStudy || "");
    return field && degree.includes(field) &&
      (!levels.length || levels.includes(levelRank[degreeLevel(row.title)])) &&
      /^\d{4}-\d{2}/.test(row.endDate) && row.endDate.slice(0, 7) <= deadline;
  });
  return fits ? "Yes" : undefined;
}

// "Are you a current college student majoring in computer science or
// related field?": Yes when a school row still under way is in a field it
// names, No with none under way; a field it does not name is left, as above.
function currentMajor(label: string, profile: Profile): string | undefined {
  const asked = label.match(/^are you (?:a |an )?(?:current|currently|presently) (?:a |an )?(?:enrolled )?(?:college |university |undergraduate |graduate )?student (?:majoring|studying|enrolled) in (.+)$/);
  if (!asked) return;
  const under = profile.education.filter((row) => studying(row));
  if (!under.length) return profile.education.length ? "No" : undefined;
  const named = asked[1].replace(/ or (?:a |an |any )?(?:closely )?related (?:technical )?(?:field|discipline|major|area)s?$/, "");
  return under.some((row) => {
    const field = normalize(row.fieldOfStudy || "");
    return field && new RegExp(`(^| )${field}( |$)`).test(named);
  }) ? "Yes" : undefined;
}

export function profileAnswer(
  field: Field,
  profile: Profile,
): Answer | undefined {
  const label = normalize(field.label);
  const qualified = qualifiedBinaryField(field);
  if (qualified && !(qualified === "workAuthorization" ? citizenAuthorizationQuestion : futureSponsorshipQuestion)
      .test(normalize(askedPart(field.label)))) return;
  const saved = profile.answers.filter((a) => normalize(a.question) === label);
  if (saved.length && !profileStandingValue(field, profile)) {
    if (/^(date|datepicker)$/.test(field.kind) && questionTopic(field.label) === "start" &&
        saved.every((answer) => normalize(answer.answer) === normalize(saved[0].answer))) {
      const date = standingAnswer(field, profile);
      if (date) return date;
    }
    const answer = normalize(saved[0].answer);
    if (!qualified || !/^(yes|no)$/.test(answer) ||
        !saved.every((a) => normalize(a.answer) === answer) ||
        normalize(authorizationAnswer(profile, field.label, qualified) || "") !== answer) return;
  }
  const fact = profileFactAnswer(field, profile);
  if (fact) return fact;
  // A recognized calculation with missing or contradictory inputs stays
  // unanswered; a broader keyword rule must not turn it into a guess.
  if (profileFactQuestion(field)) return;
  // "…you must reside within or be willing to relocate to one of the 34 states
  // in which we operate. This includes AL, AZ, …": the applicant's saved state
  // against the states the question lists. In one, they live there; in none,
  // the saved willingness to relocate says which of the other two. An unknown
  // state, or no saved willingness, leaves the question.
  if (field.options.length >= 2 && /\b(reside|live)\b/.test(label) && /\brelocat\w*\b/.test(label) && /\bstates?\b/.test(label)) {
    const us = regionsOf(geography, "US");
    const listed = new Set([
      ...[...field.label.matchAll(/\b[A-Z]{2}\b/g)].map((match) => match[0]).filter((code) => us.some((region) => region.code === code)),
      ...us.filter((region) => region.names.some((name) => label.includes(normalize(name)))).map((region) => region.code),
    ]);
    const home = profile.state ? findRegion(geography, profile.state, profile.country || undefined) : undefined;
    if (listed.size >= 5 && home?.country === "US") {
      const meaning = (option: string) => {
        const text = normalize(option);
        if (/\bnot willing\b|\bunwilling\b/.test(text)) return "notWilling";
        if (/\bwilling\b/.test(text)) return "willing";
        return /\b(live|reside)\b/.test(text) && !/\b(not|don t)\b/.test(text) ? "live" : undefined;
      };
      const savedRelocate = (profile.willingToRelocate || "").trim();
      const willing = /^yes\b/i.test(savedRelocate) ? "Yes" : /^no\b/i.test(savedRelocate) ? "No" : undefined;
      const wanted = listed.has(home.code) ? "live" : willing === "Yes" ? "willing" : willing === "No" ? "notWilling" : undefined;
      const options = field.options.filter((option) => meaning(option) === wanted);
      if (wanted && options.length === 1) return { value: options[0] };
    }
  }
  // "If you have a Non Competition/Non Solicitation Agreement with your present
  // or previous employer, please describe it below. If you do not, please list
  // "N/A."": an applicant saved as bound by none writes the token the question
  // quotes. Any other saved value describes an agreement, which is theirs.
  if (["textarea", "text"].includes(field.kind) && /\bnon ?(compet\w*|solicit\w*)\b/.test(label) &&
      normalize(profile.legal?.agreements || "") === normalize(legalDetailChoices.agreements[0])) {
    const noneToken = "(n\\/a|na|none|not applicable|nil)";
    const quoted = field.label.match(/\bif (?:you (?:do not|don['’]t|have none)|none|not|there (?:is|are) none)\b[^"“'.]{0,40}\b(?:list|write|enter|type|put|state|respond|answer)\b[^"“'.]{0,12}["“'‘]([^"”'’]{1,20})["”'’]/i);
    const bare = field.label.match(new RegExp(`\\bif (?:you (?:do not|don['’]t|have none)|none|not)\\b[^"“'.]{0,40}\\b(?:list|write|enter|type|put|state|respond|answer)\\s+${noneToken}(?![\\w/])`, "i"));
    const token = (quoted?.[1] || bare?.[1] || "").trim().replace(/[.,;]+$/, "");
    if (token && new RegExp(`^${noneToken}$`, "i").test(token)) return { value: token };
  }
  // "How are you eligible to work in this location?" as a list of ways: a
  // citizen or permanent resident of the job's country is the one that needs
  // no visa (Tailspin). Left when the job's country
  // is not known or the applicant holds another status there.
  if (/^how (are|would) you (be )?(eligible|authori[sz]ed) to work (in|at) (this|the) (location|country|role|position)$/.test(label) && field.options.length) {
    const country = jobCountry(profile);
    const entry = country ? workAuthorizations(profile).find((held) => held.country === country) : undefined;
    if (entry && (entry.status === "citizen" || entry.status === "permanent-resident"))
      return {
        value: "I hold citizenship or permanent residency (No visa/sponsorship required)",
        choices: ["I hold citizenship or permanent residency", "Citizen or permanent resident", "Citizen", "Permanent resident"],
      };
  }
  // A citizen or permanent resident of the job's country holds no temporary
  // authorization there: "Do you have temporary authorization (e.g., OPT,
  // CPT…)?" is No, and "If you are currently in OPT, are you eligible for a
  // STEM extension?" is not theirs to answer, so N/A where the list has it
  // (one employer's Workday). Anyone else is left to answer them.
  const temporaryAsked = normalize(askedPart(field.label));
  // Not when the question asks whether the applicant may work and only names
  // OPT as an example of how one might ("Are you legally authorized to work in
  // the United States? … (e.g., … F-1 Optional Practical Training (OPT))"):
  // that was answered No for a citizen, and written over the Yes the page held
  // (Oracle).
  // Nor when the question asks about sponsorship and lists visa types after it
  // ("Will you in the future need visa sponsorship? This will typically apply
  // to F1/OPT, F-1/STEM OPT, H-1B…"): the list's "STEM OPT" was read as asking
  // about an extension and left the question unanswered (iCIMS).
  const sponsorAsked = /\bsponsor/.test(normalize(askedPart(field.label).split("?")[0]));
  if (!sponsorAsked && !/\b(authori[sz]ed|eligible|permitted|entitled)\b( \w+){0,2} to work\b/.test(label) &&
      /\b(opt|cpt|optional practical training|curricular practical training|temporary (work )?authori[sz]ation)\b/.test(temporaryAsked)) {
    const entry = authorizationEntry(profile, askedPart(field.label));
    if (entry && (entry.status === "citizen" || entry.status === "permanent-resident")) {
      // "STEM OPT" named as one kind of training ("on or in the process of
      // receiving an F-1 OPT/OPT EAD/STEM OPT … or CPT?", iCIMS) asks about
      // no extension: that is No, like the rest.
      if (/^if you are\b|\bextension\b|\bstem\b(?! opt\b)/.test(temporaryAsked)) {
        const notApplicable = field.options.find((option) => /^\s*(n\/?a|not applicable)\b/i.test(option));
        if (notApplicable) return { value: notApplicable };
        // Asked outright ("Are you eligible for a 24-month OPT extension
        // based upon a US degree in STEM?", Workday), it is No: only a
        // student on F-1 OPT is. Asked "if you are on OPT", a No would read
        // as an ineligible student's, so it is left.
        return /^(are|is) you (currently )?eligible\b/.test(temporaryAsked) ? { value: "No" } : undefined;
      }
      if (/^(do|are|have|will|is)\b/.test(temporaryAsked)) return { value: "No" };
    }
  }
  // "If you answered no to the above question, what type of visa are you
  // on" beside an option for those on none ("N/A - I am a US citizen, legal
  // permanent resident, asylee or refugee", Lever): that option, for an
  // applicant whose U.S. status it names.
  if (/\b(what|which) (type|kind) of (visa|work (visa|permit|authori[sz]ation))\b/.test(label) && field.options.length) {
    const us = workAuthorizations(profile).find((entry) => entry.country === "US");
    const status = usCitizen(profile) ? "citizen" : us?.status === "permanent-resident" ? "permanent resident" : "";
    const none = status && field.options.filter((option) => {
      const text = normalize(option);
      return /^(n a|not applicable|none)\b/.test(text) && /\b(us|u s|united states)\b/.test(text) && text.includes(status);
    });
    if (none && none.length === 1) return { value: none[0] };
  }
  // "Please select your US work authorization status" as a list of
  // statuses ("US Citizen", "Permanent Resident (Green Card)", "Non-Immigrant
  // Temporary or Student Worker (EAD)", an applytojob form): the one that
  // names the applicant's saved U.S. status, when only one does.
  if (/\b(work|employment) (authori[sz]ation|eligibility) status\b|\bcitizenship status\b/.test(label) && field.options.length &&
      (askedCountry(askedPart(field.label)) || "US") === "US") {
    const us = workAuthorizations(profile).find((entry) => entry.country === "US");
    const named = usCitizen(profile) ? /\bcitizen\b/ : us?.status === "permanent-resident" ? /\b(permanent resident|green card)\b/ : undefined;
    const fits = named && field.options.filter((option) => named.test(normalize(option)) && !/\b(non|not)\b/.test(normalize(option)));
    if (fits && fits.length === 1) return { value: fits[0] };
  }
  // Generic authorization does not establish use of CPT or OPT.
  if (/^does your work authorization\b.*\binvolve (cpt|opt)\b/.test(normalize(askedPart(field.label)))) return;
  // A confirmed positive authorization answers this explicit OR question
  // without making any assertion about documentary proof. Negative
  // authorization cannot answer it because proof remains unknown.
  if (/^are you lawfully authorized to work in the (us|u s|united states) or can you provide proof of employment eligibility upon hire$/.test(normalize(askedPart(field.label))) &&
      authorizationAnswer(profile, askedPart(field.label), "workAuthorization") === "Yes")
    return { value: "Yes" };
  // Authorization is not evidence that the applicant can provide documents,
  // or that their immigration permission is temporary. Exact saved answers
  // remain available through deterministicAnswer.
  // "…submit verification of both your identity and authorization to work"
  // asks for documents too.
  // A U.S. citizen or permanent resident has that proof by their status (the
  // documents the hiring forms accept): "If hired, will you be able to
  // provide proof of your legal right to work in the United States?" was
  // left empty with no reason for a citizen (one employer's Jobvite).
  const proofAsked = normalize(askedPart(field.label));
  if (
    // ("If you are hired, can you submit verification of your right to work
    // in the U.S.?", iCIMS iForms.)
    // ("If offered employment, can you show proof that you are legally
    // authorized to work in the U.S.?", Workday.)
    /^(if (you are )?(hired|offered (employment|a position|the position|a job|the job)) )?(will|would|can|could) you (be able to )?(provide|furnish|submit|present|produce|show) (proof|documentation|evidence|documents|verification)\b/.test(proofAsked) &&
    /\b(right|authori[sz]ation|authori[sz]ed|eligibility|eligible) to work\b|\bemployment eligibility\b/.test(proofAsked) &&
    !/\b(temporary|visa|permit type|sponsor\w*)\b/.test(proofAsked)
  ) {
    const entry = authorizationEntry(profile, askedPart(field.label));
    const aboutUS = (askedCountry(askedPart(field.label)) || jobCountry(profile) || entry?.country || "") === "US";
    if (aboutUS && entry?.country === "US" && (entry.status === "citizen" || entry.status === "permanent-resident"))
      return { value: "Yes" };
  }
  // (A "lawful temporary resident" listed among the statuses that count as
  // authorized, in "Are you authorized to work… as a (i) citizen; (ii)
  // permanent resident; (iii) lawful temporary resident…?", is a status in a
  // list, not a temporary permit asked about (Oracle). So is "temporary
  // residence" in the statuses a U.S. person question lists and defines
  // (Lever): that question is answered from citizenship below.)
  // ("…require work authorization sponsorship from our company for an
  // employment-based work permit or other work authorization document?"
  // (iCIMS) names the document sponsorship is for, and asks for none.)
  if (!/\bu ?s person\b/.test(label) &&
      /\b(proof|document\w*|verification|temporary|permit type)\b/.test(normalize(askedPart(field.label)).replace(/\blawful temporary resident\b/, "")
        .replace(/\bsponsorship\b.*$/, (rest) => rest.replace(/\b(work )?authori[sz]ation documents?\b/g, ""))) &&
      /authori[sz]|right to work|visa/.test(label)) return;
  // "Do you currently have an active immigration case (ex H-1B extension,
  // green card)?" (Ashby, an employer): a U.S. citizen has none in the
  // United States. A permanent resident or a visa holder might, and a
  // citizen may have one in another country, so only a U.S. citizen asked
  // about the United States (by name, by its visas, or by the job's
  // country) is answered.
  const immigration = normalize(askedPart(field.label));
  if (/\b(have|has)\b( \w+){0,3} (active|pending|open|ongoing)( \w+){0,1} immigration (case|petition|application)/.test(immigration)) {
    const entries = workAuthorizations(profile);
    const country = askedCountry(field.label) ||
      (/\bh ?1 ?b\b|\bgreen card\b|\buscis\b/.test(immigration) ? "US" : jobCountry(profile) || (entries.length === 1 ? entries[0].country : undefined));
    if (country === "US" && citizenOf(profile, "US")) return { value: "No" };
    return;
  }
  // One box of a checkbox question (its question travels with it): the box
  // is ticked when its own label is the profile's answer to that question,
  // and left alone otherwise.
  const asked = field.kind === "checkbox" && field.question ? normalize(field.question) : "";
  if (asked) {
    // "Degree Type" beside a school and its graduation date is the degree
    // being finished there, the program ending last, and not every degree
    // the applicant holds.
    if (/^(type of degree|degree( type| level)?|level of (degree|education|study))$/.test(asked)) {
      const current = profile.education.filter((row) => row.endDate && row.title).sort((a, b) => a.endDate.localeCompare(b.endDate)).at(-1);
      const held = current ? degreeLevel(current.title) : "";
      if (!held) return;
      return { value: degreeLevel(field.label) === held ? "Yes" : "No" };
    }
    // Yes and No as boxes of their own (JazzHR's sponsorship question): the question is answered as a Yes/No choice, and the box
    // naming that answer is ticked, the other left clear.
    // The same boxes of a school's or job's row, labelled "Question: Yes"
    // (Jobvite's "Graduated?"): the row's answer to the question.
    const boxOf = label.startsWith(`${asked} `) ? label.slice(asked.length + 1) : "";
    if (/^(yes|no)$/.test(boxOf) && /work|employment|experience|education/.test(normalize(field.section || ""))) {
      const asRadio: Field = { ...field, kind: "radio", label: field.question!, question: undefined, options: ["Yes", "No"] };
      const answer = profileAnswer(asRadio, profile) ?? (deterministicAnswer(asRadio, profile) ? { value: deterministicAnswer(asRadio, profile)! } : undefined);
      if (answer && /^(yes|no)$/i.test(answer.value)) return { value: normalize(answer.value) === boxOf ? "Yes" : "No" };
    }
    if (/^(yes|no)$/.test(label)) {
      // A saved answer worded as the question itself ("Are you a U.S.
      // citizen?": Yes) is left by profileAnswer to the saved answers, read
      // here too, or neither box was ticked (JazzHR).
      const asRadio: Field = { ...field, kind: "radio", label: field.question!, question: undefined, options: ["Yes", "No"] };
      const saved = deterministicAnswer(asRadio, profile);
      const answer = profileAnswer(asRadio, profile) ?? (saved ? { value: saved } : undefined);
      return answer && /^(yes|no)$/i.test(answer.value) ? { value: normalize(answer.value) === label ? "Yes" : "No" } : undefined;
    }
    // "Please indicate all of the locations that you would be interested in
    // relocating to": an applicant who will relocate
    // anywhere is interested in every one listed. One who will not, or
    // has not said, is left to choose.
    if (/\brelocat/.test(asked) && /\b(locations?|cities|city|offices?|places?|where)\b/.test(asked)) {
      const willing = standingAnswer({ ...field, kind: "radio", label: "Are you willing to relocate?", question: undefined, options: ["Yes", "No"] }, profile);
      return willing && normalize(willing.value) === "yes" ? { value: "Yes" } : undefined;
    }
    for (const [pattern, key] of [
      [/\bsexual orientation\b/, "sexualOrientation"],
      [/\bpronouns?\b/, "pronouns"],
      // "How would you describe your gender identity? (mark all that apply)":
      // its "Man" box is the saved Male.
      [/\bgender( identity)?\b/, "gender"],
    ] as const)
      if (pattern.test(asked)) {
        const answer = canonicalAnswer(key, profile[key]);
        if (!answer || answer === "Decline") return;
        // The box's own option, without the question its label carries
        // ("Pronouns: He/him", Lever's).
        const option = field.label.startsWith(field.question!) ? field.label.slice(field.question!.length).replace(/^\s*[:\-–]\s*/, "") : field.label;
        const own = readOption(key, option);
        return { value: own === answer || (choiceSynonyms[answer] || []).some((synonym) => normalize(synonym) === normalize(option)) ? "Yes" : "No" };
      }
  }
  // Acknowledgement boxes ("I agree to the privacy policy", "I certify the
  // above is true") are ticked only when the applicant has allowed it in
  // their profile. Signatures and initials stay theirs, a box that states a
  // refusal is not an acknowledgement, and opting in to messages or marketing
  // is a preference, not one either.
  // One box of a question's options ("<question>: <option>", Lever's
  // multiple-select): the question's wording is on every box, so a "No" or
  // "No, I have remaining coursework" option is a refusal, not the
  // acknowledgement, and is left clear (report 55bf383a ticked both boxes).
  const ownOption = field.kind === "checkbox" && field.question && field.label.includes(": ")
    ? normalize(field.label.slice(field.label.lastIndexOf(": ") + 2))
    : "";
  if (
    field.kind === "checkbox" &&
    profile.acknowledgeTerms &&
    !/^no\b/.test(ownOption) &&
    /\b(agree\w*|acknowledg\w*|consent\w*|certif\w*|accept\w*|i (understand|confirm|attest|have read|authorize|hereby)|privacy (policy|notice|statement)|terms (and|of) )/.test(label) &&
    // An arbitration agreement or a waiver of the right to sue or to a jury
    // gives up legal rights: the applicant's to agree to, never a setting's.
    !/\barbitrat\w*|\bwaive\w*|\bwaiver\b|\bclass (action|or collective)\b|\bjury\b|\bsign(ature|ing|ed)?\b|\binitials?\b|\b(do not|don t|not|decline to) (agree|consent|accept|authorize|wish)\b|\b(sms|text messages?|texts?|whatsapp|marketing|newsletter|promotional|job alerts?|talent (community|network|pool)|future (job |career |employment )?(opportunit\w*|openings?|roles?|positions?)|contact me about|keep me (informed|updated|posted))\b/.test(label)
  )
    return { value: "Yes" };
  // "…I have read and understand the above statement" as Yes or No, after a
  // note or an EEO statement: an acknowledgement that the text was read, never
  // a signature, a consent or a declaration (ADP's Applicant Note).
  if (
    field.kind === "radio" &&
    profile.acknowledgeTerms &&
    field.options.some((option) => normalize(option) === "yes") &&
    /\bi have read and understand the above statement$/.test(label)
  )
    return { value: "Yes" };
  // The same standing question in other words (standing.ts).
  // An address requested to assess relocation assistance is not a willingness
  // question. A current address does not confirm a separate permanent one.
  if (/^(please )?(provide|enter)\b.*\bpermanent address\b/.test(label)) return;
  // (A commute to the job's own location is answered from where the job is
  // and where the applicant lives: standing.ts' "commute".)
  // "Willing to relocate or able to commute to Atlanta, GA?": either one
  // will do, so an applicant who will relocate says yes (Workable's YES/NO
  // radio was left to the AI step). One who will not is left to the
  // commute's own answer below.
  if (/\brelocat\w*\b.*\bor\b.*\bcommut|\bcommut\w*\b.*\bor\b.*\brelocat/.test(label)) {
    const willing = standingAnswer({ ...field, kind: "radio", label: "Are you willing to relocate?", question: undefined, options: ["Yes", "No"] }, profile);
    const yes = field.options.find((option) => normalize(option) === "yes");
    if (willing && normalize(willing.value) === "yes" && (yes || !field.options.length)) return { value: yes || "Yes" };
  }
  if (/\bable to commute\b|\bwilling and able\b.*\bon site\b/.test(label)) return questionTopic(field.label) === "commute" ? standingAnswer(field, profile) : undefined;
  // "What is your preferred geographic location?" as a box to type in: where
  // the applicant would work, not how. A model wrote "I prefer onsite work and
  // am also comfortable with hybrid or remote roles" (Woodgrove's Workday). An applicant willing to relocate is open to any location.
  if (/\bpreferred (geographic(al)? )?(work )?locations?\b/.test(label) && !field.options.length && /^(text|textarea)$/.test(field.kind) && /^yes\b/i.test(profile.willingToRelocate || ""))
    return { value: profile.city ? `Open to any location; currently in ${[profile.city, profile.state].filter(Boolean).join(", ")}` : "Open to any location" };
  // "Are you a citizen, national or permanent resident of Iran, Cuba, North
  // Korea or Syria?" asked Yes or No: No for an applicant whose citizenships
  // and home are all elsewhere (Woodgrove's Workday). Left when the profile does not say.
  // (Its question follows a paragraph with no space after the full stop:
  // "…if you are hired.Are you a citizen…".)
  // So is "Are you a foreign person of an Embargoed Country…? Examples …
  // include: Iran, North Korea, Syria, Cuba" (Lever).
  if (/\b(are|have) you (been |ever been )?(a |an )?(citizen|national|permanent resident|resident|foreign (person|national) (of|from))\b/.test(label) && sanctionedPlaces.test(label)) {
    const tie = sanctionedTie(profile);
    if (tie !== undefined) return { value: tie ? "Yes" : "No" };
  }
  // "Are you a U.S. citizen, a U.S. lawful permanent resident (i.e. green
  // card holder), or a protected individual under 8 U.S.C. Sec. 1324b (e.g.
  // refugee or asylum holder)?": a U.S. person, as the saved status says
  // (one employer's Greenhouse export-control questions).
  if (/\bu ?s citizen\b/.test(label) && /\bpermanent resident\b/.test(label) && /\b(protected individual|1324b|refugee|asylum|asylee)\b/.test(label)) {
    const person = usPerson(profile);
    // Its list may name the status instead ("U.S. Citizen", "U.S. lawful
    // permanent resident - Green card", "Protected individual … - Refugee",
    // "None of the above"): the one the saved US status names.
    const named = field.options.filter((option) => !/^(yes|no)\b/i.test(option.trim()));
    if (named.length >= 2) {
      const status = authorizationEntry(profile, "United States")?.status;
      const citizen = usCitizen(profile);
      // Never an option denying the status ("Not a U.S. Citizen", "Non-U.S.
      // Citizen"), listed before the one stating it.
      const states = (option: string, status: RegExp) => status.test(normalize(option)) && !/\b(not|non|neither|nor)\b/.test(normalize(option));
      const pick = citizen ? named.find((option) => states(option, /\bu ?s citizen\b/))
        : status === "permanent-resident" ? named.find((option) => states(option, /\b(permanent resident|green card)\b/))
        : person === false ? named.find((option) => /^none of (the )?above\b/.test(normalize(option)))
        : undefined;
      if (pick) return { value: pick };
    } else if (person !== undefined) {
      // Options not read yet (a combo box loads them when opened): Yes or
      // No, else the status by its name.
      const status = authorizationEntry(profile, "United States")?.status;
      const names = usCitizen(profile) ? ["U.S. Citizen", "US Citizen", "U.S. citizen"]
        : status === "permanent-resident" ? ["U.S. lawful permanent resident - Green card", "U.S. lawful permanent resident", "Permanent resident", "Green card holder"]
        : person ? [] : ["None of the above"];
      return field.options.length ? { value: person ? "Yes" : "No" } : { value: person ? "Yes" : "No", choices: names };
    }
  }
  // "Are you a citizen of any country that is NOT included in the following
  // list: Argentina, Australia, …?": Yes when one of the saved citizenships
  // is not named there, No when every one is. Left when a citizenship's
  // country is only partly named ("Korea" for the Republic of Korea).
  const notListed = /\bcitizen of any country that is not (included )?(in|on) the following list\b(.*)$/.exec(label);
  if (notListed) {
    // Read entry by entry, as the question separates them: a country inside
    // another's name ("Guinea" in "Equatorial Guinea") is not listed, a
    // short name ("UK", "UAE") is, and so is a longer wording of the same
    // country ("People's Republic of China (PRC)").
    const raw = /following list\b\s*:?([\s\S]*)$/i.exec(field.label)?.[1] ?? notListed[3];
    const entries = raw.split(/[,;\n]+/).map((entry) => normalize(entry).replace(/^(and|or) /, "")).filter(Boolean);
    const citizenships = citizenshipsOf(profile);
    const generic = /^(united|states|republic|kingdom|islands?|democratic|people|peoples|federal|of|the|and|saint|new|south|north|east|west)$/;
    const countryOf = new Map<string, string>();
    for (const code of Object.keys(geography.countries)) for (const name of countryNames(code)) countryOf.set(normalize(name), code);
    let outside = false;
    let unsure = !citizenships.length || !entries.length;
    for (const code of citizenships) {
      const names = countryNames(code).map(normalize).filter(Boolean);
      const holds = (entry: string) => names.includes(entry) ||
        (!countryOf.has(entry) && names.some((name) => name.length >= 4 && ` ${entry} `.includes(` ${name} `)));
      if (entries.some(holds)) continue;
      // Only partly named ("Korea" for the Republic of Korea): left.
      if (entries.some((entry) => entry.length >= 4 && !generic.test(entry) && names.some((name) => ` ${name} `.includes(` ${entry} `)))) unsure = true;
      else outside = true;
    }
    if (outside) return { value: "Yes" };
    if (!unsure) return { value: "No" };
  }
  // One box of a question's options that begins with Yes or No ("Yes, I
  // confirm the above", "No, I have remaining coursework"): the standing
  // answer to the question picks the box that says it. Read on the box's
  // label, which carries the whole question, the answer "Yes" to "available
  // to begin full-time work" ticked the No box too.
  if (field.kind === "checkbox" && field.question && /^(yes|no)\b/.test(ownOption)) {
    const asked = standingAnswer({ ...field, kind: "radio", label: field.question, question: undefined, options: ["Yes", "No"] }, profile);
    return asked && /^(yes|no)$/i.test(asked.value) ? { value: ownOption.startsWith(normalize(asked.value)) ? "Yes" : "No" } : undefined;
  }
  const standing = standingAnswer(field, profile);
  if (standing) return standing;
  // Inside one row of an education section, a question is about that row's
  // school: its own graduation date, and the profile's GPA only when that row
  // is the program the GPA belongs to (the one ending last).
  const educationRow = /education/.test(normalize(field.section || "")) ? educationRowFor(profile, normalize(field.section || ""), field.index) : undefined;
  // A school's kind, from its degree: one employer's SuccessFactors lists
  // College, GED, High School, Junior College and Trade School under
  // "Education Type", and left it to the applicant.
  if (educationRow && /^(education|school|institution) type$|^type of (education|school|institution)$/.test(label)) {
    const level = degreeLevel(educationRow.title);
    if (/^(bachelor|master|mba|doctorate)$/.test(level)) return { value: "College", choices: ["College", "University", "College/University", "4 Year College"] };
    if (level === "associate") return { value: "Junior College", choices: ["Junior College", "Community College", "2 Year College"] };
  }
  // "Anticipated graduation season": the term the coming end date falls in.
  // December ends the Fall term and is winter by the calendar, so it answers
  // only a list that offers one of the two.
  if (/\bgraduat\w* (season|term|semester|quarter)\b/.test(label)) {
    const coming = expectedGraduation(profile.education);
    if (!coming) return;
    const [year, month] = coming.split("-").map(Number);
    const seasons = month >= 3 && month <= 6 ? ["Spring"] : month <= 2 ? ["Winter"] : month <= 8 ? ["Summer"] : month <= 11 ? ["Fall", "Autumn"] : ["Fall", "Autumn", "Winter"];
    const named = seasons.map((season) => `${season} ${year}`);
    if (!field.options.length) return month === 12 ? undefined : { value: named[0] };
    const offered = field.options.filter((option) => named.some((name) => normalize(name) === normalize(option)));
    return offered.length === 1 ? { value: offered[0] } : undefined;
  }
  // "When is your expected graduation date (month and year)?" as a list of
  // combined seasons ("Spring/Summer 2027", "Fall/Winter 2027", "Winter 2029
  // or later"): the option holding the coming end date's season and year.
  // So is a list of single seasons beside a catch-all with no date ("Summer
  // 2027", "Winter 2027", …, "Future Graduation Date", Lever): December is
  // its Winter when the list offers no Fall of that year.
  if (/\b(anticipated|expected|projected)\b.*\bgraduat/.test(label) && field.options.length) {
    const dated = field.options.filter((option) => !/^(future|other|later)\b.*\b(date|graduation)?$/.test(normalize(option)) || /\b(19|20|21)\d{2}\b/.test(option));
    const read = dated.map((option) => ({
      option,
      seasons: [...normalize(option).matchAll(/\b(spring|summer|fall|autumn|winter)\b/g)].map((m) => (m[1] === "autumn" ? "fall" : m[1])),
      year: Number(normalize(option).match(/\b((?:20|21)\d{2})\b/)?.[1]),
      later: /\bor later\b|\band (beyond|after)\b/.test(normalize(option)),
    }));
    if (read.every((entry) => entry.seasons.length && entry.year) && (read.some((entry) => entry.seasons.length > 1) || (dated.length < field.options.length && read.length >= 2))) {
      const coming = expectedGraduation(profile.education);
      if (!coming) return;
      const [year, month] = coming.split("-").map(Number);
      const seasons = month >= 3 && month <= 6 ? ["spring"] : month <= 2 ? ["winter"] : month <= 8 ? ["summer"] : month <= 11 ? ["fall"] : ["fall", "winter"];
      const exact = read.filter((entry) => !entry.later && entry.year === year && entry.seasons.some((season) => seasons.includes(season)));
      if (exact.length === 1) return { value: exact[0].option };
      if (exact.length) return;
      const later = read.filter((entry) => entry.later && (year > entry.year || (year === entry.year && entry.seasons.some((season) => seasons.includes(season)))));
      return later.length === 1 ? { value: later[0].option } : undefined;
    }
  }
  // "What degree program are you actively enrolled in?": the level of the
  // program under way, or "Not Currently Enrolled" with none.
  if (/^what (degree|degree program|program) are you (actively |currently )*(enrolled|pursuing)( in)?$/.test(label) && field.options.length) {
    const row = latestRow(profile.education);
    const underway = row && studying(row) === true ? row : undefined;
    const level = underway ? degreeLevel(`${underway.title} ${underway.fieldOfStudy || ""}`) : "";
    const pattern = !underway
      ? /\bnot (currently )?enrolled\b|\bnone\b/
      : level === "master" || level === "mba" ? /\bmaster(s|\b)/
      : level === "doctorate" ? /\bph ?d\b|\bdoctor/
      : level === "bachelor" ? /\bundergrad|\bbachelor/
      : level === "associate" ? /\bassociate/
      : undefined;
    const matched = pattern && field.options.filter((text) => pattern.test(normalize(text)));
    return matched && matched.length === 1 ? { value: matched[0] } : undefined;
  }
  // "Please indicate your current year of study in college": counted from
  // the start of the program still under way (an employer: an M.S.
  // begun August 2025 is in its second year). A graduate student is no
  // undergraduate class; one that is gets its class's name in a list.
  if (/\b(current )?year (of|in) (study|school|college|university|the program)\b|\bclass standing\b|\bacademic standing\b|\bwhat year are you in\b/.test(label)) {
    const today = localDate();
    // Only a program the profile says is under way: an empty end date alone
    // does not.
    const current = profile.education.find((row) => /^\d{4}-\d{2}/.test(row.startDate) && row.startDate.slice(0, 7) <= today.slice(0, 7) && (row.current === true || (row.current !== false && Boolean(row.endDate) && row.endDate.slice(0, 10) >= today)));
    if (!current) return;
    const [startYear, startMonth] = current.startDate.split("-").map(Number);
    const [nowYear, nowMonth] = today.split("-").map(Number);
    const year = Math.floor(((nowYear - startYear) * 12 + nowMonth - startMonth) / 12) + 1;
    if (year < 1 || year > 6) return;
    const ordinal = ["First", "Second", "Third", "Fourth", "Fifth", "Sixth"][year - 1];
    const graduate = /\b(master|masters|m ?s|msc|mba|meng|ph ?d|doctor\w*|graduate)\b/.test(normalize(`${current.title} ${current.fieldOfStudy || ""}`));
    if (graduate)
      return field.options.length || field.kind === "combobox" || field.kind === "select"
        ? { value: "Graduate Student", choices: ["Graduate", "Graduate Student", "Grad Student", "Master's", "Masters", "Master's Student", "Graduate School", `${ordinal} Year Graduate`] }
        : { value: `${ordinal} year of graduate study` };
    const standing = ["Freshman", "Sophomore", "Junior", "Senior"][year - 1];
    return field.options.length || field.kind === "combobox" || field.kind === "select"
      ? { value: standing || `${ordinal} Year`, choices: [`${ordinal} Year`, `${year}${["st", "nd", "rd"][year - 1] || "th"} Year`] }
      : { value: standing ? `${ordinal} year (${standing})` : `${ordinal} year` };
  }
  // The rest, in parts, in the same order.
  const context: AnswerContext = { field, profile, label, qualified, saved, immigration, asked, educationRow };
  for (const part of [educationAndPlaceAnswer, studyAndPayAnswer, experienceAndDemographicsAnswer]) {
    const answer = part(context);
    if (answer !== NEXT) return answer;
  }
  return screeningAnswer(context);
}

// Part of profileAnswer: Graduation and education status, a project link, locations, countries of citizenship, a school or job's place, and the highest degree.
// An answer, or undefined to leave the field unanswered; NEXT when none
// of these rules asks it, for the next part to try.
function educationAndPlaceAnswer({ field, profile, label, asked, educationRow }: AnswerContext): Answer | undefined | typeof NEXT {
  // "Will you have completed 30 college credit hours at the time of the
  // internship term…?": a finished bachelor's degree is well past any such
  // count. Otherwise left alone.
  if (/\bcompleted (at least )?\d+ (college |semester |university )?credit hours\b/.test(label) &&
      profile.education.some((row) => /\bbachelor|\bb\.?\s?(s|a|sc|eng)\b\.?/i.test(`${row.title} ${row.details || ""}`) && /^\d{4}-\d{2}/.test(row.endDate) && row.endDate.slice(0, 7) < currentMonth()))
    return field.options.length ? { value: "Yes" } : undefined;
  const pursuing = pursuingByDeadline(label, profile);
  if (pursuing) return { value: pursuing };
  const major = currentMajor(label, profile);
  if (major) return { value: major };
  const skill = namedSkillLevel(field, label, profile);
  if (skill) return { value: skill };
  // "Anticipated graduation month/year" comes from the latest education end
  // date; an ongoing program without an end date leaves it to the user.
  // Never for a Yes/No asked about it ("Are you … with an anticipated
  // graduation date of Spring 2028 or earlier?" was offered "December 2027").
  // "What year did you or, if you have not graduated, will you receive your
  // degree?" asks the same.
  // Amazon's: "In what month and year did you (or do you expect to) graduate
  // from your highest degree?"
  // an employer asks it as "Expected degree completion date" (Month, Day, Year),
  // and also names "your most recent graduation date" in the preamble of a
  // question that asks the highest degree received, which is not this
  // (report).
  // SmartRecruiters' "Which year did/do you Graduate?".
  if ((/\b(anticipated|expected|projected)\b.*\bgraduat|\bgraduation (date|month|year)\b|\b(which|what) year (did |do |will |would )+you graduate\b|\bwill you (receive|earn|complete|be awarded) (your|the|a) degree\b|\b(month|year|date) in which you will (receive|earn|complete|be awarded) (your|the|a) degree\b|\bexpect to graduate\b|\b(anticipated|expected|projected) (degree )?completion date\b/.test(label)) &&
      !/\bwhat is (the |your )?highest (level of )?(education|degree|diploma)\b/.test(label) &&
      !/^(are|is|do|does|did|will|would|have|has|can) (you|your)\b/.test(label)) {
    // Only a date still ahead is an anticipated graduation; a finished
    // degree's end date is not.
    const latest = educationRow
      ? /^\d{4}-\d{2}/.test(educationRow.endDate) ? educationRow.endDate : undefined
      : expectedGraduation(profile.education);
    if (!latest) return;
    const [year, monthNumber] = latest.split("-");
    const month = months[Number(monthNumber) - 1];
    if (!month) return;
    const day = latest.match(/^\d{4}-\d{2}-(\d{2})$/)?.[1];
    // One part of a date split in three after its question: Oracle's "What is
    // your expected year of graduation? Month", "? Day" and "? Year" each got
    // the whole date, or the year.
    // (Workday's carry it as "<question>: Month".)
    // Or after a sentence: one employer's "…input the first of the month.: Month".
    // Or after a plain colon: Workday's questionnaire "Please input your
    // anticipated graduation date: Month" got "May 2027" in its Month and
    // Day (read back as 02/20, Woodgrove).
    // Also with no colon: Oracle's "Projected Completion Date Month" was
    // written "May 2027" (eihu).
    const part = field.label.match(/(?:\?\s*:?|[.:]\s*:|\bdate\s*:|\bdate\s+|\s-\s)\s*(month|day|year)\s*$/i)?.[1].toLowerCase();
    if (part === "year") return { value: year };
    if (part === "month") return { value: month, choices: [month.slice(0, 3), monthNumber, String(Number(monthNumber))] };
    // A day the profile does not hold is the 1st where the question says so,
    // and for a list of days (a required Day select rejects the date without
    // one; Pinpoint's "- Day" beside its Month and Year).
    if (part === "day") return day ? { value: String(Number(day)), choices: [day] } : /\bfirst of the month\b/i.test(field.label) || field.options.length ? { value: "1", choices: ["01"] } : undefined;
    // A question for the month alone ("Please select your Graduation
    // Month", its year asked apart; Oracle's cx-select shows no options until
    // opened and got "December 2027" against months), or a list of only months, takes the
    // month: "December 2027" matched none of one employer's twelve.
    const monthsOnly = field.options.length >= 12 && field.options.every((option) => months.some((name) => normalize(option) === normalize(name) || normalize(option) === normalize(name.slice(0, 3))));
    if (monthsOnly || ((field.options.length > 0 || field.kind === "combobox") && /\bmonth\b/.test(label) && !/\byear\b/.test(label) && !/\bdate\b/.test(label)))
      return { value: month, choices: [month.slice(0, 3), monthNumber, String(Number(monthNumber))] };
    const span = monthSpan(field.options, year, Number(monthNumber));
    if (span) return { value: span };
    // A date picker takes a whole date, whatever its label asks: "2027" in
    // SuccessFactors' was invalid. Amazon's names its
    // format: "Date: Year-Month-Day".
    if (day && /\b(year month day|yyyy mm dd)\b/.test(label)) return { value: `${year}-${monthNumber}-${day}` };
    if (field.kind === "datepicker" && day) {
      const written = writtenDate(latest, { ...field, kind: "text" }, profile);
      // A calendar's box with no format the profile names takes the date
      // itself; the calendar is driven to it (Tesla's).
      return { value: written || latest.slice(0, 10) };
    }
    if (/\byear\b/.test(label) && !/\bmonth\b/.test(label))
      return { value: year };
    // A box that asks for a date takes the whole date when the profile has
    // the day: typed "May 2027", a date picker makes it the 1st (an Ashby
    // form showed 05/01/2027 for a profile date of the 10th).
    if (day && /\bdate\b/.test(label) && !/\bmonth\b/.test(label) && !field.options.length && /^(text|textbox|date)$/.test(field.kind))
    {
      const written = writtenDate(latest, field, profile);
      return written ? { value: written } : undefined;
    }
    // A list read only once opened (Oracle's) may hold quarters.
    const quarter = Math.floor((Number(monthNumber) - 1) / 3) * 3;
    return {
      value: `${month} ${year}`,
      choices: [
        `${month.slice(0, 3)} ${year}`,
        `${monthNumber}/${year}`,
        `${Number(monthNumber)}/${year}`,
        `${year}-${monthNumber}`,
        `${months[quarter]} - ${months[quarter + 2]} ${year}`,
      ],
    };
  }
  // "Education status" lists "Completed", "In progress" and the like: the
  // row's end date says which, and a row without one says nothing.
  if (
    /education/.test(normalize(field.section || "")) &&
    // SuccessFactors names it "Result": Did Not Complete, Graduated or In
    // Progress (Fabrikam).
    /^((education|degree|completion) status|result|outcome)$/.test(label)
  ) {
    const end = profile.education[field.index || 0]?.endDate || "";
    if (!/^\d{4}-\d{2}/.test(end)) return;
    return end.slice(0, 7) <= currentMonth() && !profile.education[field.index || 0]?.current
      ? { value: "Completed", choices: ["Complete", "Graduated"] }
      : {
          value: "In progress",
          choices: ["In Progress", "Currently attending", "Currently enrolled", "Ongoing"],
        };
  }
  // "Share a link that showcases something you've built": a project or
  // portfolio link question answered with the profile's GitHub or website.
  if (
    /\b(link|url|website)\b/.test(label) &&
    /\b(built|shipped|projects?|portfolio|work samples?|showcases?|github)\b/.test(label) &&
    // Not one project told about ("a link to a recent project… include a
    // brief description… the challenges"): a profile link is no such answer.
    !/\b(a|one|your) (recent |favorite |favourite |single |specific |particular )?project\b|\bdescri(be|ption)\b|\bchallenges?\b|\btell us\b/.test(label) &&
    (profile.github || profile.website)
  )
    return {
      value: fullURL(
        // One naming GitHub gets the GitHub link, though it says "or
        // portfolio" too: "GitHub or portfolio link" was given the profile's
        // product website, which is neither (Bask Health).
        /\b(portfolio|website)\b/.test(label) && !/\bgithub\b/.test(label)
          ? profile.website || profile.github || ""
          : profile.github || profile.website,
      ),
    };
  // A plain "Location" box outside any job or school row (Rippling) asks
  // where the applicant is: "City, State" as text.
  if (
    label === "location" &&
    !/work|employment|experience|education/.test(normalize(field.section || "")) &&
    /^(text|textbox)$/.test(field.kind) &&
    !field.options.length &&
    profile.city
  )
    return { value: [profile.city, profile.state].filter(Boolean).join(", ") };
  // Countries of citizenship listed one by one ("Country 1 Name",
  // one employer's SuccessFactors): the applicant's
  // citizenships in the order they listed them. "Country of citizenship"
  // asks for one, so it is answered only for a single citizenship.
  // The status held in it, "Type of Status 1", is a citizen's; left empty, the
  // site would not take the page.
  const citizenships = citizenshipsOf(profile).length
    ? citizenshipsOf(profile)
    : usCitizen(profile) ? ["US"] : [];
  const nth = label.match(/^country (1|one|2|two|3|three) name$/)?.[1];
  const listed = nth ? citizenships[{ 1: 0, one: 0, 2: 1, two: 1, 3: 2, three: 2 }[nth]!] : /^(country of citizenship|citizenship country)$/.test(label) && citizenships.length === 1 ? citizenships[0] : undefined;
  if (listed) {
    const name = countryNamesOf(geography, listed)[0];
    if (name) return { value: name === "United States" ? "United States" : name, choices: countryNames(name) };
  }
  if (/^type of status (1|one)$/.test(label) && citizenships.length)
    return { value: "Citizen", choices: [...citizenWordings, "Citizenship"] };
  // A school's or job's own City, State and Country are where it is, from its
  // row, never the applicant's home: Penn State's row got "Arizona", and the
  // school list it governs then held only Arizona's. Without a place for the row, nothing is said.
  // A form with one school entry names its place "School City" and "School
  // State" outside any row (iCIMS, International): the
  // school last attended, where its row says so.
  const schoolPlace = /^school (city|state)( province)?$/.exec(label);
  const history = normalize(field.section || "");
  if (
    schoolPlace ||
    (/work|employment|experience|education/.test(history) &&
      (countryLabel.test(label) || /^city$/.test(label) || stateLabel.test(label) || placeStateLabel.test(label)))
  ) {
    const row = schoolPlace
      ? latestRow(profile.education.filter((entry) => entry.organization))
      : (/education/.test(history) ? profile.education : profile.work)[field.index || 0];
    if (!row) return;
    const parts = (row.location || "").split(",").map((part) => part.trim()).filter(Boolean);
    const city = row.city || (parts.length > 1 ? parts[0] : "");
    const region = row.state || (parts.length > 1 ? parts[1] : "");
    const country = row.country || (parts.length > 2 ? parts[2] : placeCountry(geography, { region }));
    const found = findRegion(geography, region, country);
    if (/^city$/.test(label) || schoolPlace?.[1] === "city") return city ? { value: city } : undefined;
    if (countryLabel.test(label))
      return country ? { value: country, choices: countryNames(country) } : undefined;
    if (!region) return;
    const name = found ? found.names[0] : region;
    // A list older than a state lists the state it was made from: one
    // iCIMS India list has no Telangana (made from Andhra Pradesh in 2014),
    // and Hyderabad's job was left without a State. The applicant chose
    // Andhra Pradesh there; a list holding the state itself is answered with it.
    // A list naming the state in any form ("TS - Telangana") never takes the old one.
    const listed = field.options.some((option) => ` ${normalize(option)} `.includes(` ${normalize(name)} `));
    const formerly = listed ? undefined : formerRegions[normalize(name)];
    return { value: name, choices: found ? [name, found.code, ...(formerly ? [formerly] : [])] : [name] };
  }
  // A country chosen from a list may be listed under another of its names
  // ("United States" for the profile's "United States of America"; Greenhouse's
  // phone country list).
  if (countryLabel.test(label) && profile.country && (field.options.length || /combobox|listbox|select/.test(field.kind)))
    return { value: profile.country, choices: countryNames(profile.country) };
  // Location pickers search by city but list "City, State, Country".
  if (label === "address city region country" && profile.city && profile.country)
    return { value: [profile.city, profile.state, profile.country].filter(Boolean).join(", ") };
  if (
    (/^(city|current city|location|location city|current location|your location( search by city)?|where (do you( currently)? live|are you( currently)? (located|based)))( city( state)?( country)?)?$/.test(label) || /^(what|which) city do you( currently)? live in$/.test(label)) &&
    (label !== "location" || !/work|employment|experience|education/.test(normalize(field.section || ""))) &&
    profile.city
  ) {
    // A plain text box is written as asked: "Where are you currently
    // located? (City, State)" got the country too, from the list's wording.
    // A box that asks only for the city gets only the city: "Tucson" became
    // "Tucson, Arizona".
    if (/^(text|textbox)$/.test(field.kind) && !field.options.length && /^(current )?city$/.test(label))
      return { value: profile.city };
    if (/^(text|textbox)$/.test(field.kind) && !field.options.length)
      return {
        value: [profile.city, profile.state, /\bcountry\b/i.test(field.label) ? profile.country : ""].filter(Boolean).join(", "),
      };
    const countries = [
      profile.country,
      /united states|^usa?$/i.test(profile.country) ? "United States" : "",
    ].filter(Boolean);
    // Meta's list words each place "City, ST" ("Menlo Park, CA"): the state's code too.
    const region = profile.state ? findRegion(geography, profile.state, profile.country || undefined) : undefined;
    const regionCode = region && normalize(region.code) !== normalize(profile.state) ? region.code : undefined;
    return {
      value: profile.city,
      choices: [
        ...countries.map((country) =>
          [profile.city, profile.state, country].filter(Boolean).join(", "),
        ),
        [profile.city, profile.state].filter(Boolean).join(", "),
        ...(regionCode ? [[profile.city, regionCode].join(", ")] : []),
      ],
    };
  }
  if (stateLabel.test(label) && profile.state) {
    const found = findRegion(geography, profile.state, profile.country || undefined);
    const code = found && normalize(found.code) !== normalize(profile.state) ? found.code : undefined;
    if (code) return { value: profile.state, choices: [code] };
  }
  // A school, major or degree asked of one level of study (JazzHR): "Highest Degree Earned/Pursuing", "Completion
  // date of your highest degree (mm/yyyy)", "Name of the School:
  // Undergraduate Degree", "Field of Study / Major: Graduate/MBA/PhD Degree".
  // "Earned" alone counts only a degree already finished.
  // Also as a sentence: "What is the highest level of education you have
  // completed?" (SuccessFactors), or "What's your highest level of education
  // completed?" (JazzHR).
  // Or as the last question after a preamble: "If hired by an employer, we will
  // verify your most recent graduation date and the highest degree or
  // diploma received. What is the highest level of education you've
  // received?".
  // "Please select your education" as High School/GED, Less Than High
  // School/GED or Beyond High School: anyone with a college degree, finished
  // or under way, is beyond it (it was left to the AI step).
  // A field-of-study list of broad areas ("Engineering – Computer Science &
  // Technology", "Engineering (Non-Computer Science)", "Business &
  // Management"): a computing degree is the computer science area. It was
  // left to the AI step.
  if (/\bfield of study\b|\bmajor\b/.test(label) && /^(select|combobox|radio)$/.test(field.kind)) {
    const area = field.options.find((option) => /\bcomputer science\b/i.test(option) && !/\bnon[- ]?computer\b/i.test(option));
    if (area && field.options.length > 3 && !field.options.some((option) => normalize(option) === "computer science") &&
        profile.education.some((row) => /\b(computer science|software engineering|computing)\b/i.test(row.fieldOfStudy || "")))
      return { value: area };
  }
  const beyondHighSchool = field.options.find((option) => /^beyond high school\b/i.test(option.trim()));
  if (beyondHighSchool && /\beducation\b/.test(label) && profile.education.some((row) => levelRank[degreeLevel(row.title)] >= levelRank.associate))
    return { value: beyondHighSchool };
  const lastAsk = normalize(field.label.match(/([^.?!]*\?)\s*$/)?.[1] || "");
  const highestPattern = /^(?:what(?: i|'| )?s )?(?:the |your )?highest (?:level of )?(?:degree|education)(?: level)?(?: (?:that )?you (?:have|ve))?((?: (?:earned|obtained|completed|attained|received|pursuing|in progress))*)$/;
  // "Degree you are currently pursuing or have completed" (Oracle): the same
  // highest degree, held or under way.
  const pursuedOrHeld = /^(?:the |your )?degree you are (?:currently )?pursuing or have completed$/;
  const highest = label.match(highestPattern) || label.match(pursuedOrHeld) || (lastAsk ? lastAsk.match(highestPattern) : null);
  if (highest) {
    // A bare "highest level of education" asks what is held: a degree still
    // under way is not it (one form's free-text box got a master's due next
    // year). A text box also names the degree under way, with its expected
    // date; a list takes the finished one. Only "pursuing" or "in progress"
    // asks for the degree under way.
    const pursuing = /pursuing|in progress/.test(highest[1] || "") || pursuedOrHeld.test(label) || pursuedOrHeld.test(lastAsk);
    const held = rowAtLevel(profile, "highest", pursuing);
    if (!highest[1] && !pursuing) {
      const underWay = rowAtLevel(profile, "highest", true);
      if (!held) return underWay ? { value: underWay.title, choices: degreeAliases(underWay.title) } : undefined;
      const end = underWay?.endDate.match(/^(\d{4})-(\d{2})/);
      if (underWay && underWay !== held && /^(text|textarea)$/.test(field.kind) && !field.options.length)
        return { value: `${held.title} (${underWay.title} in progress${end ? `, expected ${months[Number(end[2]) - 1]} ${end[1]}` : ""})` };
    }
    return held ? { value: held.title, choices: degreeAliases(held.title) } : undefined;
  }
  // "Please select your degree type" (BA/BS, Masters, PhD, N/A) beside a
  // graduation month and year is the degree being finished, the highest
  // held or under way (one employer's SmartRecruiters screening).
  if (/^(?:please )?(?:select |choose |enter )?(?:your )?(?:degree type|type of degree|degree level|level of degree)$/.test(label)) {
    const row = rowAtLevel(profile, "highest");
    if (!row) return;
    if (!field.options.length) return { value: row.title, choices: degreeAliases(row.title) };
    const level = degreeLevel(row.title);
    const listed = field.options.filter((option) => degreeLevel(option) === level);
    return listed.length === 1 ? { value: listed[0] } : undefined;
  }
  // "Today's Date" beside the applicant's typed name: the day it is filled.
  // So is an "Application Date" (an Ashby calendar, report d27d766a): a
  // calendar takes the date itself and is driven to it.
  if (/^(?:today s date|todays date|current date|today|application date|date of application)$/.test(label) && !field.options.length) {
    const written = writtenDate(localDate(), field.kind === "datepicker" ? { ...field, kind: "text" } : field, profile);
    if (field.kind === "datepicker") return { value: written || localDate() };
    return written ? { value: written } : undefined;
  }
  const completion = label.match(/^(?:completion|graduation) date (?:of|for) (?:your )?highest degree( mm yyyy)?$/);
  if (completion && !field.options.length) {
    const end = rowAtLevel(profile, "highest")?.endDate.match(/^(\d{4})-(\d{2})/);
    if (!end) return;
    const month = months[Number(end[2]) - 1];
    return completion[1] || !month ? { value: `${end[2]}/${end[1]}` } : { value: `${month} ${end[1]}` };
  }
  return NEXT;
}

// Part of profileAnswer: Languages, the major or school of one level of study, expected pay, and a GPA and its scale.
// An answer, or undefined to leave the field unanswered; NEXT when none
// of these rules asks it, for the next part to try.
function studyAndPayAnswer({ field, profile, label, saved, asked, educationRow }: AnswerContext): Answer | undefined | typeof NEXT {
  // Inside a row of a Languages section (Workday's): that language's skills
  // take its level, and "I am fluent in this language" says whether it is
  // fluent. an employer names the overall
  // level "All".
  // SuccessFactors' "Language Skills" rows: Language, then Speak, Read and
  // Write (Fabrikam).
  if (/^(edit )?languages?( spoken| skills?| proficiency)?$/.test(normalize(field.section || "")) && profile.languages?.length) {
    const row = profileLanguages(profile.languages)[field.index || 0];
    if (row && /\bfluent\b/.test(label) && field.kind === "checkbox") return { value: isFluent(row) ? "Yes" : "No" };
    if (row && /^language( name)?$/.test(label)) return { value: row.language };
    // Workday numbers them: "1 - Listening" … "5 - Overall" (a report).
    if (row?.level && /^(\d+ )?(all|comprehension|overall|reading|speaking|writing|listening|read|speak|write|listen|level|proficiency( optional)?)$/.test(label)) {
      const choices = levelChoices(row.level);
      return { value: choices[0], choices };
    }
  }
  // A bare "Language" list, its section not named (Oracle's wingtip form): the language the applicant knows best.
  if (label === "language" && /^(combobox|select)$/.test(field.kind) && !field.section && profile.languages?.length) {
    const known = profileLanguages(profile.languages);
    const best = known.find((row) => row.level === "native") || known.find((row) => row.level === "fluent") || known[0];
    // Its list names each language by country ("English (Australia)", "English
    // (Canada)", …, no plain "English"): the applicant's own country's.
    if (best)
      return {
        value: best.language,
        choices: [
          ...(profile.country ? [`${best.language} (${profile.country})`] : []),
          ...(/united states|^usa?$/i.test(profile.country || "") ? [`${best.language} (United States)`, `${best.language} (United States of America)`, `${best.language} (US)`] : []),
        ],
      };
  }
  // "Languages" or "What languages do you speak?" as one text box: each
  // language with how well, from the profile's list.
  if (/^(languages?( spoken)?|(what|which) languages? (do|can) you (speak|read|write)\b.*)$/.test(label) && profile.languages?.length && /^(text|textbox|textarea)$/.test(field.kind) && !field.options.length) {
    const spoken = profileLanguages(profile.languages).map((row) => (row.level ? `${row.language} (${row.level[0].toUpperCase()}${row.level.slice(1)})` : row.language));
    return spoken.length ? { value: spoken.join(", ") } : undefined;
  }
  // "What languages are you fluent in?" as a list (one employer's Ashby radios): the languages the applicant speaks natively or fluently,
  // or all they speak when the question asks only what they speak. One
  // choice takes the first of them the list has; a box of a checkbox list
  // is ticked when its language is one of them.
  // "In which language(s) are you business fluent?" as a Greenhouse
  // multi-select, its options unread until it opens: the first fluent
  // language, picked from the list's own options as it opens (Riot Games).
  // "Language Skill(s) (Check all that apply)" as one box per language, each
  // named with a code ("English (ENG)", one employer's Workday): a box is ticked for each language the profile lists.
  if (field.kind === "checkbox" && field.question && profile.languages?.length && /^language skills?\b/.test(normalize(field.question))) {
    const named = normalize((field.label.startsWith(field.question) ? field.label.slice(field.question.length) : field.label).replace(/^\s*:\s*/, "").replace(/\s*\([^)]*\)\s*$/, ""));
    return { value: profileLanguages(profile.languages).some((row) => normalize(row.language) === named) ? "Yes" : "No" };
  }
  const languagesAsked = (field.question ? normalize(field.question) : label).match(/^(?:in )?(?:(?:what|which) languages?(?: s)? (?:are you|do you|can you) (?:business )?(fluent in|speak)|languages? (?:you are |you re )?(fluent in|spoken)|(?:what|which) languages?(?: s)? (?:are you|do you) (?:speak )?(?:business )?fluent(?:ly)?)\b/);
  if (languagesAsked && profile.languages?.length && (field.options.length || field.kind === "checkbox" || field.kind === "combobox")) {
    const fluentOnly = /fluent/.test(languagesAsked[0]);
    const known = profileLanguages(profile.languages).filter((row) => !fluentOnly || isFluent(row)).map((row) => row.language);
    if (!known.length) return;
    if (field.kind === "checkbox" && field.question) {
      const option = normalize(field.label.startsWith(field.question) ? field.label.slice(field.question.length) : field.label);
      return { value: known.some((language) => normalize(language) === option) ? "Yes" : "No" };
    }
    if (!field.options.length) return { value: known[0], choices: known.slice(1) };
    const offered = known.filter((language) => field.options.some((option) => normalize(option) === normalize(language)));
    return offered.length ? { value: offered[0], choices: offered.slice(1) } : undefined;
  }
  // "What area was your major in?": the program being studied now,
  // the one ending last. The model answered with the finished degree's.
  // So is "I am working towards a degree in the following discipline: Choose
  // all that apply" (Oracle).
  if (/^what (area|field|subject) (was|is) your major( in)?$|^what (was|is) your major$|^i am working towards a degree in the following discipline( choose all that apply)?$/.test(label)) {
    const current = profile.education.filter((row) => row.fieldOfStudy && /^\d{4}-\d{2}/.test(row.endDate)).sort((a, b) => a.endDate.localeCompare(b.endDate)).at(-1);
    // A list without the program (Oracle's has Computer Science and no Data
    // Science) is left for the applicant: a neighbouring discipline would
    // misstate the degree.
    return current?.fieldOfStudy ? { value: current.fieldOfStudy, choices: nameVariants(current.fieldOfStudy).slice(0, 1) } : undefined;
  }
  const leveled = label.match(/^(?:name of (?:the |your )?)?(school|university|college|institution|field of study(?: major)?|major)(?: name)? (?:for )?(?:your )?(undergraduate|bachelor s?|graduate(?: mba)?(?: phd)?|master s?) degree$/);
  if (leveled) {
    const row = rowAtLevel(profile, /^(undergraduate|bachelor)/.test(leveled[2]) ? "undergraduate" : "graduate");
    if (!row) return;
    if (/field of study|major/.test(leveled[1])) return row.fieldOfStudy ? { value: row.fieldOfStudy } : undefined;
    return { value: row.organization, choices: schoolChoices(row) };
  }
  // Expected pay: hourly when the question asks per hour, yearly when it
  // asks per year; a plain salary question gets the yearly figure, or the
  // hourly one said as hourly. A list of ranges is left to the applicant.
  if (/\b(salary|compensation|pay|wage|rate)\b/.test(label) &&
      (/\b(expect\w*|desired|requirements?|range|target|looking for)\b/.test(label) || /^(wage or salary|salary or wage|salary|wage|pay) required$/.test(label)) &&
      !field.options.length && !/^(checkbox|radio|select)$/.test(field.kind)) {
    // A box that takes only a number gets the figure alone, as does one the
    // site has refused the written figure in ("Invalid number." for "USD
    // 100,000", Fabrikam's SuccessFactors).
    return salaryAnswer(profile.salary, { label, numeric: numberOnly(field) || (!!field.invalid && !!field.value) });
  }
  // The currency list beside the pay figure ("Select currency type", ADP's):
  // the one the applicant gave their pay in, as the list names it ("United
  // States Dollar ( USD )").
  // Avature's reads "Currency" with its list's placeholder run on
  // ("CurrencySelect an option").
  if (/^(select |choose )?(a )?(the )?currency( type)?( ?select an option)?$/.test(label) && /^(combobox|select)$/.test(field.kind) && profile.salary?.min !== undefined) {
    const names = currencyListNames(profile);
    if (names.length) return { value: names[0], choices: names.slice(1) };
  }
  // The pay period beside it, a radio group with no label of its own
  // (Avature's Hourly / Monthly / Annually): the period the applicant gave
  // their pay in.
  if (field.kind === "radio" && profile.salary?.min !== undefined && field.options.length >= 2) {
    const periods = field.options.map((option) => normalize(option));
    if (periods.every((option) => /^(hourly|daily|weekly|bi weekly|monthly|annual|annually|yearly)$/.test(option))) {
      const wanted = { hour: /^hourly$/, month: /^monthly$/, year: /^(annual|annually|yearly)$/ }[profile.salary.period];
      const option = field.options.find((candidate) => wanted.test(normalize(candidate)));
      if (option) return { value: option };
    }
  }
  // A GPA is its own row's, on that row's scale: the row asked about, or
  // the program held now or ended last.
  // A question about the highest degree earned ("…for your highest earned
  // degree") is the last finished one's, never the program still under way:
  // with no GPA saved for that degree it is left.
  const earned = /\b(highest|most recent|last) (earned|completed|conferred) degree\b|\b(highest|most recent) degree (earned|completed|conferred)\b/.test(label);
  const finished = latestRow(profile.education.filter((row) => !row.current && !(row.endDate && row.endDate.slice(0, 10) > localDate())));
  // One asked of a degree level ("GPA (Undergraduate)", "GPA (Doctorate)", a
  // Greenhouse form's three lists) is that level's row's, or none: each list
  // got the master's GPA.
  const levelAsked = !educationRow && /\b(c?gpa|grade point average)\b/.test(label)
    ? /\bundergrad\w*|\bbachelor\w*/.test(label) ? "bachelor" : /\b(doctora\w*|ph ?d)\b/.test(label) ? "doctorate" : /\b(graduate|master\w*)\b/.test(label) ? "master" : undefined
    : undefined;
  const ofLevel = levelAsked ? latestRow(profile.education.filter((row) => (degreeLevel(row.title) === "mba" ? "master" : degreeLevel(row.title)) === levelAsked && row.gpa?.trim())) : undefined;
  const gpaRow = educationRow ?? (levelAsked ? ofLevel : earned ? (finished?.gpa?.trim() ? finished : undefined) : latestRow(profile.education.filter((row) => row.gpa?.trim())));
  const gpa = gpaRow?.gpa?.trim() || "";
  // A box to write in that asks for several parts of one's education at once
  // ("…your highest level of education including the school you attended,
  // degree, and your cumulative GPA", UltiPro's) is one line for the highest
  // row, never the bare GPA the GPA rules below would write.
  if (/^(text|textarea)$/.test(field.kind) && !field.options.length && /\b(c?gpa|grade point average)\b/.test(label) &&
    /\b(school|university|college|institution)\b/.test(label) && /\b(degree|education)\b/.test(label) && profile.education.length) {
    const top = highestRow(profile.education) ?? latestRow(profile.education);
    if (!top) return;
    const monthYear = (date: string) => (/^\d{4}-\d{2}/.test(date) ? `${MONTH_NAMES[Number(date.slice(5, 7)) - 1]} ${date.slice(0, 4)}` : "");
    const underWay = (row: typeof top) => Boolean(row.current || (row.endDate && row.endDate.slice(0, 7) >= currentMonth()));
    const line = (row: typeof top, withGpa: boolean) => {
      const ends = monthYear(row.endDate);
      const school = row.organization.trim() && (ends ? `${row.organization.trim()} (${underWay(row) ? "expected " : ""}${ends})` : row.organization.trim());
      return [row.title.trim(), row.fieldOfStudy?.trim().replace(/^(?:[BM]\.?\s?[AS]\.?|Ph\.?\s?D\.?|MBA|M\.?Eng\.?|B\.?Eng\.?)\s+(?=\w)/i, ""), school, withGpa && row.gpa?.trim() ? `GPA ${row.gpa.trim()}` : ""].filter(Boolean).join(", ");
    };
    let value = line(top, true);
    if (!value) return;
    if (underWay(top)) {
      const done = latestRow(profile.education.filter((row) => row !== top && !underWay(row) && line(row, false)));
      if (done) value += `; ${line(done, false)}`;
    }
    return { value };
  }
  // The scale a question states ("out of 4.0", "on a 10-point scale",
  // "percentage"), when it states one.
  const statedScale = (text: string) =>
    /\bpercent\w*\b|\bout of 100\b|\b100 ?point\b/.test(text) ? "100"
      : /\bout of 10(\.0)?\b|\b10(\.0)? ?point\b|\bcgpa\b/.test(text) ? "10"
        : /\bout of 5(\.0)?\b|\b5(\.0)? ?point\b/.test(text) ? "5"
          : /\bout of 4(\.0)?\b|\b4(\.0)? ?point\b|\b4 0 scale\b/.test(text) ? "4" : undefined;
  // "Do you meet the minimum GPA requirement of 3.0?" (one employer's Oracle form): a yes/no threshold, answered by comparing only when
  // the applicant's GPA is on the scale the question uses (four points
  // unless it says otherwise). Higher is better on these scales; a scale
  // the applicant called "other" (where 1.0 may be the best) never is.
  const floor = field.label.match(/\b(?:c?gpa|grade point average)\b[^?]*?\b(\d{1,2}(?:\.\d{1,2})?)\b|\b(\d{1,2}(?:\.\d{1,2})?)\b[^?]*?\b(?:c?gpa|grade point average)\b/i);
  // Also when the options are not read yet (a Workday list shows them only
  // once opened): "Do you have a 3.0 gpa or higher?" got the profile's
  // "3.84", which no Yes/No list holds (Lucerne).
  if (floor && /\b(minimum|at least|or (higher|above|better|greater)|meet|above|exceed)/i.test(field.label) &&
      (!field.options.length ||
        (field.options.some((option) => normalize(option) === "yes") && field.options.some((option) => normalize(option) === "no")))) {
    const threshold = Number(floor[1] || floor[2]);
    const scale = statedScale(label) || (threshold <= 4 ? "4" : undefined);
    const value = Number(gpa);
    if (!gpa || !Number.isFinite(value) || !scale || gpaRow?.gpaScale !== scale) return;
    return { value: value >= threshold ? "Yes" : "No" };
  }
  // The system a grade is kept in, a list of its own ("Cumulative GPA
  // (Grading System)" over "Cumulative GPA (Grade/Mark/GPA)", Oracle's
  // education form): the scale of the GPA saved, chosen before the
  // grade. Its wording names the scale; none is chosen for a scale it lacks.
  if (/\b(c?gpa|grade point average)\b/.test(label) && /\b(grading|grade) (system|scale)\b/.test(label) && gpa) {
    const scale = gpaRow?.gpaScale && gpaRow.gpaScale !== "other" ? gpaRow.gpaScale : Number(gpa) <= 4 ? "4" : undefined;
    if (!scale) return;
    const choices = scale === "100"
      ? ["GPA (out of 100)/Percentage", "Percentage", "GPA (out of 100)"]
      : [`GPA/Grade (out of ${scale})`, `GPA (out of ${scale})`, `Grade (out of ${scale})`, `${scale}.0 scale`];
    return { value: choices[0], choices: choices.slice(1) };
  }
  // "on a 4.0 scale" says which scale the GPA asked is on; it does not ask for the scale.
  const scaleWords = label.replace(/\bon an? \d+( \d+)?( point)? scale\b/g, " ");
  if (
    /\b(c?gpa|grade point average)\b/.test(label) &&
    !/\b(scale|maximum|max|weighted)\b/.test(scaleWords) &&
    gpa &&
    (!educationRow || educationRow.gpa?.trim())
  ) {
    // A question on another scale than the row's is left: a GPA is never
    // converted. A range list ("3.5 - 3.74") is a four-point one.
    const asked = statedScale(label);
    if (asked && asked !== gpaRow?.gpaScale) return;
    if (!asked && field.options.length && gpaRow?.gpaScale !== "4") return;
    const scale = Number(gpaRow?.gpaScale);
    return { value: gpa, ...(gpaRow?.gpaScale === "4" || asked ? { numeric: Number(gpa), ...(Number.isFinite(scale) && scale > 0 ? { scale } : {}) } : {}) };
  }
  // The scale itself, when asked: "GPA scale", "out of".
  if (/\b(c?gpa|grade point average)\b/.test(label) && /\b(scale|out of|maximum|max)\b/.test(scaleWords) && gpaRow?.gpaScale && gpaRow.gpaScale !== "other" && gpa)
    return { value: gpaRow.gpaScale, choices: [`${gpaRow.gpaScale}.0`], numeric: Number(gpaRow.gpaScale) };
  // "Do you have previous internship, co-op, and/or directly relevant work
  // experience?" (Oracle's pills: "No" / "Yes- other company"): yes when the
  // profile holds work entries.
  if (/^do you have (any )?(previous|prior) internship co ?op (and or )?(directly )?relevant work experience$/.test(label) && profile.work.length)
    return { value: "Yes", choices: ["Yes- other company", "Yes - other company"] };
  if (
    (/\bhow many\b.*\b(internships?|co ?ops?)\b/.test(label) ||
      /^(number of )?(prior |previous )?(internships?|co ?ops?)( completed)?$/.test(label)) &&
    profile.internshipCount
  ) {
    const count = Number(profile.internshipCount);
    return {
      value: String(count),
      numeric: count,
      choices: count === 0 ? ["None", "Zero", "0"] : undefined,
    };
  }
  // "How many years of work experience do you have?":
  // the months the profile's jobs cover, each month once however many jobs
  // share it, up to this month. A question about one role or skill ("as a
  // Data Analyst", "with Python") is another question.
  // "Did you obtain this degree in the last 24 months?" after a question for
  // the highest degree received: that degree, finished,
  // and when.
  // "Did you complete the most recent degree listed, and receive notice of
  // your graduation?" (Litware's iCIMS form): the
  // profile's latest school row, finished or not. One with no end date and
  // not marked current says nothing.
  if (/^(?:did|have) you (?:complete|finish|earn|receive|obtain)\w* (?:the |your )?(?:most recent|latest|last) degree\b/.test(label)) {
    const latest = latestRow(profile.education);
    const done = latest ? graduated(latest) : undefined;
    if (done !== undefined) return { value: done ? "Yes" : "No" };
  }
  return NEXT;
}

// Part of profileAnswer: When the last degree was earned, where the applicant would move from, years of experience, and demographic answers.
// An answer, or undefined to leave the field unanswered; NEXT when none
// of these rules asks it, for the next part to try.
function experienceAndDemographicsAnswer({ field, profile, label, saved, asked }: AnswerContext): Answer | undefined | typeof NEXT {
  const recent = label.match(/\b(?:did you )?(?:obtain|receive|earn|complete|get)\w* (?:this|that|the|your) degree (?:in|within) the (?:last|past) (\d+) (month|year)s?\b/);
  if (recent) {
    const thisMonth = currentMonth();
    const finished = profile.education
      .filter((row) => /^\d{4}-\d{2}/.test(row.endDate) && row.endDate.slice(0, 7) <= thisMonth && !row.current)
      .sort((a, b) => levelRank[degreeLevel(b.title)] - levelRank[degreeLevel(a.title)] || b.endDate.localeCompare(a.endDate))[0];
    if (finished) {
      const [year, month] = finished.endDate.split("-").map(Number);
      const [nowYear, nowMonth] = thisMonth.split("-").map(Number);
      const since = (nowYear - year) * 12 + (nowMonth - month);
      const limit = Number(recent[1]) * (recent[2] === "year" ? 12 : 1);
      return { value: since <= limit ? "Yes" : "No" };
    }
  }
  // Where the applicant would move from, asked as a place: "…please tell us
  // the city, state, and zip code you'd be moving from" was answered "Yes", as relocation is.
  if ((field.kind === "text" || field.kind === "textarea") && profile.city &&
      (/\bcity\b.*\bstate\b.*\b(zip|postal)\b/.test(label) || /\b(moving|relocating) from\b/.test(label))) {
    // A label that also names the street ("Please enter your address (Street
    // Address, City, State, Zip Code)") asks for the street too: it was given
    // the city, state and code alone.
    const street = /\bstreet\b/.test(label) && profile.address?.trim() ? profile.address.trim() : "";
    const place = [street, profile.city, [profile.state, profile.postalCode].filter(Boolean).join(" ")].filter(Boolean).join(", ");
    return { value: place };
  }
  // Years with one skill or in one kind of work ("…professional work
  // experience with the following: C/C++", "…designing HPC…", one employer's iCIMS) are never more than the applicant's years of work in all:
  // a list's "less than N years" is true when all of it is under N. Any
  // other choice needs the applicant.
  if (field.options.length && !/^how many years of (total |overall |professional |work |paid )*(work )?experience do you have$/.test(label) &&
      /\byears of (professional |work |relevant |hands on )*(work )?experience\b|\bprofessional (work )?experience\b.*\b(following|with|in)\b|\byears (of experience )?(with|in|using|designing|building|working)\b/.test(label)) {
    const total = totalWorkYears(profile);
    if (total !== undefined) {
      const under = field.options.filter((option) => {
        const bound = option.match(/\b(?:less than|under|fewer than|below)\s*(\d+(?:\.\d+)?)\s*(?:years?|yrs?)\b/i);
        return bound && total < Number(bound[1]);
      });
      if (under.length === 1) return { value: under[0] };
    }
  }
  if (/^how many years of (total |overall |professional |work |paid )*(work )?experience do you have$/.test(label)) {
    const years = totalWorkYears(profile);
    if (years !== undefined) return { value: String(years), numeric: years };
  }

  // Demographic answers the profile holds. Each option is read the same way
  // as the profile's answer and chosen only when it states the same thing;
  // "(Not Hispanic or Latino)" is dropped first so "White (Not Hispanic or
  // Latino)" reads as White. An answer no option states is left alone.
  // The disability form (CC-305) can ask only "Please check one of the boxes
  // below:"; then its options ask it, one having a disability and one not.
  const disabilityOptions = field.options.filter((option) => /\bdisabilit/i.test(option));
  // So can the veteran form: Jobvite's "Choose One" whose options are "I
  // identify as one or more of the classifications of protected veteran…" and
  // "I am not a protected veteran".
  const veteranOptions = field.options.filter((option) => /\bveterans?\b/i.test(option));
  const demographic =
    (
      [
        [/\bhispanic\b|\blatin[oa]x?\b/, "hispanic"],
        [/\brace\b|\bethnicit/, "ethnicity"],
        [/\bgender\b|^sex$/, "gender"],
        [/\bveteran(?:s|status)?\b/, "veteranStatus"],
        [/\bdisabilit/, "disabilityStatus"],
      ] as const
    )
      // The topic named first: one employer's "Race/Ethnicity" defines its race
      // categories after its name, "Hispanic or Latino" first among them,
      // and was read as the Hispanic question and left.
      .map(([pattern, topic]) => ({ topic, at: label.search(pattern) }))
      .filter((found) => found.at >= 0 && !(found.topic === "gender" && genderAtBirth.test(label)))
      .sort((a, b) => a.at - b.at)[0]?.topic ||
    // A race list drawn as one checkbox per group under its question
    // ("Select the races you identify with." over "Asian", "White"… on
    // Oracle Recruiting): each box's label is only a group's name, so the
    // question says the topic.
    (field.kind === "checkbox" && /\braces?\b|\bethnicit/.test(normalize(field.question || "")) ? "ethnicity" : undefined) ||
    // A list whose only answers are "Hispanic/Latino" and "Not
    // Hispanic/Latino" asks the Hispanic question, whatever its name (UKG
    // Pro's "Ethnic Origin").
    (field.options.length === 2 && field.options.every((option) => /\bhispanic\b|\blatin[oa]x?\b/i.test(option)) &&
      field.options.some((option) => /\b(not|non)\b/i.test(option.replace(/-/g, " "))) ? "hispanic" : undefined) ||
    (["Yes", "No"].every((answer) =>
      disabilityOptions.some((option) => readOption("disabilityStatus", option) === answer),
    )
      ? "disabilityStatus"
      : (["Yes", "No"].every((answer) =>
          veteranOptions.some((option) => readOption("veteranStatus", option) === answer),
        )
        ? "veteranStatus"
        : undefined));
  // A definition after a group's name ("Asian … A person having origins in …
  // the Indian Subcontinent") names other groups' places: only the name is
  // read.
  const groupName = (option: string) =>
    option
      .replace(/\(\s*not hispanic[^)]*\)/i, "")
      .replace(/(?<=\S\s*)\b(a person|all persons|persons) (of|having|who)\b.*$/is, "");
  // The profile's demographic answers are for U.S. equal-opportunity
  // questions. Another country's (the UK's Equality Act, Canada's
  // employment equity, a caste or an Indigenous identity) defines its groups
  // and terms differently, and is left to the applicant.
  // The U.S. form's own race definitions ("A person having origins in any
  // of the original peoples of the Far East … China, India, Japan") name
  // places that are no other country's question: one employer's Race/Ethnicity
  // label carried them and was left.
  const definedAway = `${field.question || ""} ${field.label}`.replace(/\b(a person|all persons) (of|having origins in|who identify)\b[^.]*?(?=\b(hispanic|white|black|native hawaiian|asian|american indian|two or more)\b|$)/gis, " ")
    // Nor do its own category names ("American Indian" is not India's).
    .replace(/\b(american indian|alaska(n)? native|native hawaiian|pacific islander)\b/gi, " ")
    // Nor the U.S. veterans' law the veteran form quotes: the "Vietnam Era
    // Veterans' Readjustment Assistance Act" is no Vietnamese question (a
    // report: the veteran radios were left to the model).
    .replace(/\bvietnam era\b/gi, " ");
  if (demographic && (
    countriesNamed(geography, definedAway).some((country) => country !== "US") ||
    /\b(equality act|employment equity|visible minorit\w*|aboriginal|torres strait|first nations|indigenous|metis|inuit|caste|scheduled (caste|tribe)|socio ?economic|religio\w*)\b/.test(normalize(`${field.question || ""} ${field.label}`)
      // A U.S. equal-opportunity statement lists religion among the grounds it
      // does not discriminate on ("on the basis of race, religion, color…"):
      // that names no religion question.
      .replace(/\b(on the basis of|regardless of|because of|without regard to)\b[^.]*/gi, " "))
  )) return;
  // Workday lists each answer as its own checkbox ("No, I do not have a
  // disability…"): the box is ticked when its own label states the answer.
  if (demographic && field.kind === "checkbox") {
    const answer = canonicalAnswer(demographic, profile[demographic]);
    if (!answer) return;
    const stated = readOption(demographic, groupName(label));
    // A plain "Asian" box is the U.S. group for the profile's East, South
    // and Southeast Asian, as in a list below.
    const plainAsian = demographic === "ethnicity" && / Asian$/.test(answer) && stated === "East Asian" &&
      /\basian\b/i.test(groupName(label)) && !/\b(east|south|southeast|central|west)\b/i.test(groupName(label));
    // "Asian (including South Asian, Southeast Asian, East Asian…)": the whole
    // Asian group, not the first subgroup its note names. A note that names
    // subgroups covers the saved one only when it lists it.
    const [group, included] = label.split(/\bincluding\b/, 2);
    const asianNote = demographic === "ethnicity" && / Asian$/.test(answer) && included !== undefined && /^\W*asian\W*$/i.test(group) &&
      (!/\b(east|south|southeast) asian\b/i.test(included) || new RegExp(`\\b${answer}\\b`, "i").test(included));
    const asian = demographic === "ethnicity" && included !== undefined && /^\W*asian\W*$/i.test(group) ? asianNote : stated === answer || plainAsian;
    return { value: asian ? "Yes" : "No" };
  }
  // A race list whose options load only when it opens (Greenhouse's
  // "Please identify your race", a report): the answer and the
  // ways US lists word it, matched when the list opens. A plain "Asian"
  // answers for East, South and Southeast Asian, as above; an exact option
  // still wins over it.
  // ADP Workforce Now's "Ethnicity" list stands alone above a separate "Race"
  // list and holds only "Hispanic or Latino" / "Not Hispanic or Latino": the
  // Hispanic question, answered from the saved Hispanic answer, or from the
  // ethnicity when that is all the profile holds.
  if (demographic === "ethnicity" && !field.options.length && /combobox|listbox/.test(field.kind) && /^\s*ethnicity\s*(\(optional\))?\s*\*?\s*$/i.test(label)) {
    const own = canonicalAnswer("hispanic", profile.hispanic);
    const answer = own || (profile.ethnicity ? (canonicalAnswer("ethnicity", profile.ethnicity) === "Hispanic/Latinx" ? "Yes" : "No") : "");
    if (answer === "Yes") return { value: "Hispanic or Latino", choices: ["Hispanic or Latino", "Hispanic/Latino", "Hispanic"] };
    if (answer === "No") return { value: "Not Hispanic or Latino", choices: ["Not Hispanic or Latino", "Not Hispanic/Latino", "Non-Hispanic or Latino", "Not Hispanic"] };
    if (answer === "Decline") return { value: "Decline to answer", decline: true };
  }
  if (demographic === "ethnicity" && !field.options.length && /combobox|listbox/.test(field.kind)) {
    const answer = canonicalAnswer("ethnicity", profile.ethnicity);
    const wordings: Record<string, string[]> = {
      "African American": ["Black or African American"],
      "Hispanic/Latinx": ["Hispanic or Latino"],
      "Native American": ["American Indian or Alaska Native", "American Indian or Alaskan Native"],
      "Pacific Islander": ["Native Hawaiian or Other Pacific Islander"],
      White: ["White"],
      "Two or More": ["Two or More Races"],
      "East Asian": ["Asian"],
      "South Asian": ["Asian"],
      "Southeast Asian": ["Asian"],
    };
    const names = wordings[answer];
    if (!names) return;
    // Workday adds the country: "Asian (Not Hispanic or Latino) (United
    // States of America)".
    return { value: answer, choices: names.flatMap((name) => [name, `${name} (Not Hispanic or Latino)`,
      `${name} (United States of America)`, `${name} (Not Hispanic or Latino) (United States of America)`]) };
  }
  // A veteran list whose options load only when it opens (Oracle's Veteran
  // Status, a report): left to the model, which typed "I am not a veteran"
  // into a list of "Not a Protected Veteran", "Not disclosed" and "Protected
  // Veteran", and matched none. The answer and the ways lists word it are
  // matched when it opens; only a wording equal to an option is taken.
  // A veteran's discharge date (Oracle's "Newly Separated Veteran Discharge
  // Date Month") is no veteran question: it was handed "I am not a veteran".
  if (demographic === "veteranStatus" && /\b(date|month|day|year)\b/.test(label)) return;
  if (demographic === "veteranStatus" && !field.options.length && /combobox|listbox/.test(field.kind)) {
    const answer = canonicalAnswer("veteranStatus", profile.veteranStatus);
    const military = plainAnswer(profile.answers.find((saved) => questionTopic(saved.question) === "military")?.answer);
    const protectedNo = ["Not a Protected Veteran", "I am not a protected veteran", "Not Protected Veteran", "I am not a protected veteran (OFCCP)"];
    const wordings: Record<string, string[]> = {
      Yes: ["Protected Veteran", "I am a protected veteran", "I identify as one or more of the classifications of protected veteran"],
      // Never served: "not a veteran" is true too; a veteran outside the
      // protected groups is only "not a protected veteran".
      // A Yes/No list ("Are you a veteran or active member of the Armed
      // Forces?") says it "No"; the typed "I am not a veteran" matched none
      // of its options.
      // Greenhouse words it "No, I am not a veteran or active member";
      // Eightfold "I am neither a protected or non-protected US veteran"
      // (beside "I am a US veteran in a non-protected status").
      No: military === "No" ? ["I am not a veteran", "Not a veteran", ...protectedNo, "No", "No, I am not a veteran or active member", "No, I am not a veteran", "I am neither a protected or non-protected US veteran"] : protectedNo,
      Decline: ["Decline to answer", "Not disclosed", "I do not wish to self-identify", "I don't wish to answer", "Prefer not to say"],
    };
    const names = wordings[answer];
    return names ? { value: names[0], choices: names } : undefined;
  }
  // A gender combobox that lists its options only once opened: the answer and
  // the other words for it ("Man" for Male, "Woman" for Female) are looked for.
  if (demographic === "gender" && !field.options.length && /combobox|listbox/.test(field.kind)) {
    const answer = canonicalAnswer("gender", profile.gender);
    // ADP Workforce Now words them "Man/Male" and "Woman/Female".
    if (answer === "Male" || answer === "Female")
      return { value: answer, choices: [...(choiceSynonyms[answer] || []), ...(answer === "Male" ? ["Man/Male", "Male/Man"] : ["Woman/Female", "Female/Woman"])] };
  }
  if (demographic && field.options.length) {
    const answer = canonicalAnswer(demographic, profile[demographic]);
    if (!answer) return;
    const read = (option: string) => readOption(demographic, groupName(option));
    let choices = field.options.filter((option) => read(option) === answer);
    // US lists have one "Asian" for the profile's East, South and Southeast
    // Asian; it answers for each when the list names none of them.
    if (!choices.length && / Asian$/.test(answer))
      choices = field.options.filter(
        (option) =>
          read(option) === "East Asian" &&
          /\basian\b/i.test(groupName(option)) &&
          !/\b(east|south|southeast|central|west)\b/i.test(groupName(option)),
      );
    // "Not a protected veteran" is true of someone who never served and of
    // a veteran outside the protected groups, and a list may word the two
    // apart: one employer's offered "I am a veteran but do not fall under the
    // protected classifications" and "I have no military experience", and
    // the first was chosen for someone who never served. The saved military answer decides; without it, only a
    // wording that says neither is taken.
    if (demographic === "veteranStatus" && answer === "No") {
      const neverServed = (option: string) => /\b(no (prior )?military|never served|not a veteran|have not served|no service|neither (a )?protected (or|nor) (a )?non[- ]?protected)\b/i.test(option);
      const served = (option: string) => /\bi (am|identify as) an? (\w+ )?veteran\b/i.test(option);
      const military = plainAnswer(profile.answers.find((saved) => questionTopic(saved.question) === "military")?.answer);
      if (military === "No") {
        const never = choices.filter(neverServed);
        choices = never.length ? never : choices.filter((option) => !served(option));
      } else if (military === "Yes") choices = choices.filter((option) => !neverServed(option));
      else choices = choices.filter((option) => !served(option) && !neverServed(option));
    }
    // Only options that read as a plain decline; the generic decline match
    // would also take one that states a group.
    if (answer === "Decline")
      return choices.length ? { value: "Decline to answer", choices } : undefined;
    return choices.length ? { value: answer, choices } : undefined;
  }
  return NEXT;
}

// Part of profileAnswer: The school attended last, government work, a security clearance, screening questions, and how the applicant says their name and the identity answers they saved.
// An answer, or undefined to leave the field unanswered.
function screeningAnswer({ field, profile, label, qualified, saved, immigration, asked }: AnswerContext): Answer | undefined {
  // "Which university are you currently attending or did you last attend?":
  // the school question as a sentence. Only the listed school is chosen; one
  // the list lacks is left for the applicant to put under "Other".
  // The school attended now, else the one attended last.
  const lastSchool = latestRow(profile.education.filter((row) => row.organization));
  const school = lastSchool?.organization;
  if (
    lastSchool && school &&
    /^(which|what) (university|college|school)( or (university|college))? (are you|do you|did you)\b.*\b(attend\w*|enrolled|graduat\w*)\b/.test(normalize(askedPart(field.label))) &&
    !/\bhigh school\b/.test(label)
  )
    return { value: school, choices: schoolChoices(lastSchool) };
  // Asked of the question itself: the notes after it ("Please select Yes if
  // you will require the company to… in order to work") read like a second
  // question and are not one.
  // A saved "Never a government employee or public official" answers whether
  // the applicant has worked for a government entity: No. The model, held to
  // the saved words, found no source for "government entity". Military service, relatives and clearances
  // are other questions, left to it.
  // "Within the past five (5) years have you served as a civilian employee or
  // a U.S. Military Commissioned Officer for the U.S. Government?" is the same
  // question, with military service in it too: No for one who saved that they
  // are not a veteran.
  const governmentAsked = normalize(askedPart(field.label)).replace(/^(within|in|during) the (past|last) [a-z0-9 ]*? years? /, "");
  const neverServed = /^i am not a veteran\.?$/i.test((profile.veteranStatus || "").trim());
  if (
    /^never\b/i.test((profile.legal?.government || "").trim()) &&
    /^(have|are|were|did) you\b/.test(governmentAsked) &&
    /\b(work\w*|employ\w*|serv\w*)\b/.test(governmentAsked) &&
    /\bgovernment (entity|entities|agency|agencies|employee|employer|organization|body|bodies|office)|\bpublic (official|office)\b|\b(employee|officer)\b.* for the (u s |united states |federal )?government$/.test(governmentAsked) &&
    // (Of the whole question: "(This includes military service)" is a note.)
    !/\b(relative|family|spouse|friend|clearance)\b/.test(label) &&
    (neverServed || !/\b(military|armed forces|veteran)\b/.test(label))
  )
    return { value: "No" };
  // "Are you eligible to obtain a U.S. security clearance? This is typically
  // based on having U.S. citizenship and … a background investigation": a
  // citizen with no convictions is, by the applicant's own saved details. It
  // left alone, the site's stored "No" stood. Holding one, and what could prevent one, are other questions.
  const clearanceAsked = normalize(askedPart(field.label));
  if (
    /^(are|would) you\b.*\b(eligible|able|qualified) to (obtain|get|receive|be granted|acquire)\b.*\bclearance\b/.test(clearanceAsked) &&
    usCitizen(profile) &&
    /^no\b/i.test((profile.legal?.criminal || "").trim())
  )
    return { value: "Yes" };
  // And by the same details nothing known stands in the way of one: "Are you
  // aware of anything that may prevent you from obtaining a government
  // security clearance?".
  if (
    /^(are you aware|do you know|is there)\b.*\b(prevent|disqualify|keep|stop)\w*\b.*\bclearance\b/.test(clearanceAsked) &&
    usCitizen(profile) &&
    /^no\b/i.test((profile.legal?.criminal || "").trim())
  )
    return { value: "No" };
  // A saved "Willing to complete a background check and drug screening"
  // answers whether the applicant is willing to undergo one: Yes. Left to the
  // model, it answered from the saved words. Consenting, authorizing or
  // agreeing to one is the applicant's own act, and stays theirs.
  const checkAsked = normalize(askedPart(field.label));
  if (
    /^willing\b/i.test((profile.legal?.screening || "").trim()) &&
    // "If you receive a conditional offer of employment, will you submit to
    // a drug test and background check?" (an Oracle questionnaire) asks the same.
    (/^(are|would) you\b.*\b(willing|able|prepared)\b.*\b(undergo|complete|submit to|pass|take)\b.*\b(background (check|investigation|screening)|drug (test|screen)\w*)\b/.test(checkAsked) ||
      /^(if you (receive|are (offered|extended)|accept)\b.*\b)?will you (undergo|complete|submit to|take)\b.*\b(background (check|investigation|screening)|drug (test|screen)\w*)\b/.test(checkAsked)) &&
    !/\b(consent\w*|authori[sz]\w*|agree\w*|sign\w*|acknowledg\w*)\b/.test(checkAsked)
  )
    return { value: "Yes" };
  const screening = screeningQuestion(normalize(askedPart(field.label)));
  // Remote menus have no options until opened. The confirmed binary answer
  // can reach that menu; the page still requires one exact matching option.
  const remoteBinary = ["combobox", "listbox"].includes(field.kind) &&
    // Also after "Now or in the future" ("Now or in the future will you need
    // immigration assistance?", a Greenhouse list read only when opened).
    /^((now|currently|today) or in the future )?(are|do|will|would|can)\b/.test(normalize(askedPart(field.label))) &&
    // "…to work in the country in which you are applying" names no country
    // (one employer's Greenhouse form); "which country" asks one.
    !/\b(temporary|present employer|current employer|country|location|netherlands|portugal|proof|document|permit type)\b/.test(
      normalize(askedPart(field.label))
        .replace(/\b(in )?the country (in which|where|to which|for which) you (are|will be|would be) (applying|working|located)( for (a|the|this) (position|role|job))?\b/, "")
        // "…in the country or jurisdiction where the position to which you
        // are applying is located" (one employer's Workday).
        .replace(/\b(in )?the country or jurisdiction (where|in which) the (position|role|job) (to which|for which) you are applying is located\b/, "")
        // "…to legally work in the location associated with this job posting"
        // (one employer's form) names none either.
        .replace(/\b(in )?the (location|region|geographic region|country)( associated with| of| specified for| for) (this|the) (job|role|position|posting|job posting|internship)\b/, "")
        // "…in the country/region you are applying for?" (Microsoft's
        // careers site).
        .replace(/\b(in )?the country (or )?region (you are|you re|that you are) applying (for|to)\b/, "")
        // "…to work in that country? e.g. (work permit)" follows "…in the
        // country where this position is located?" (one employer's Workday): the job's country again.
        .replace(/\b(in )?that country\b/, ""),
    );
  // The yes/no question as a box to write in ("Are you legally eligible for
  // employment in the United States?" as a UKG Pro text area): the plain
  // answer, never one asked with a status, a type or details to give.
  if (screening && !field.options.length && /^(text|textarea)$/.test(field.kind) &&
    /^(are|do|will|would|can|could) you\b/.test(normalize(askedPart(field.label))) &&
    !/\b(explain|describe|details?|provide|list|specify|which|what|status|type|if (yes|no|so))\b/.test(normalize(field.label))) {
    const answer = authorizationAnswer(profile, askedPart(field.label), screening.field);
    if (answer === "Yes" || answer === "No") return { value: answer };
  }
  if (screening && (field.options.length || remoteBinary)) {
    const answer = authorizationAnswer(profile, askedPart(field.label), screening.field);
    if (answer !== "Yes" && answer !== "No") return;
    // These sentence choices state additional facts. Match their complete
    // wording only when the answer bank explicitly confirms those facts;
    // a generic binary answer never chooses an immigration status.
    const question = normalize(askedPart(field.label));
    const confirmedSaved = (pattern: RegExp, wanted: string) => {
      const answers = profile.answers.filter(saved => pattern.test(normalize(saved.question)));
      return answers.length > 0 && answers.every(saved => normalize(saved.answer) === wanted);
    };
    const citizenOption = citizenAuthorizationOption;
    const visaOption = visaAuthorizationOption;
    // The applicant's U.S. status, which these U.S. sentences state.
    const usStatus = workAuthorizations(profile).find((entry) => entry.country === "US")?.status;
    const permanent = usStatus === "citizen" || usStatus === "permanent-resident";
    const entries = workAuthorizations(profile);
    const aboutUS = (askedCountry(askedPart(field.label)) || jobCountry(profile) || (entries.length === 1 ? entries[0].country : "")) === "US";
    if (screening.field === "workAuthorization" && answer === "Yes" &&
      citizenAuthorizationQuestion.test(question) &&
      field.options.some(option => [citizenOption, visaOption].some(value => normalize(option) === normalize(value)))) {
      const wanted = confirmedSaved(/^are you a (us|u s|united states) citizen$/, "yes") || permanent
        ? citizenOption
        : usStatus === "visa" ? visaOption : undefined;
      const exact = wanted && field.options.find(option => normalize(option) === normalize(wanted));
      return exact ? { value: exact } : undefined;
    }
    if (screening.field === "sponsorship" && !screening.invert && qualifiedBinaryField(field) === "sponsorship") {
      if (answer === "Yes") {
        // Generic sponsorship Yes does not establish an existing transferable
        // visa or a need for new sponsorship. A literal plain Yes is sufficient.
        if (!field.options.some(option => normalize(option) === "yes")) return;
      } else {
        // A U.S. citizen or permanent resident will never need it there.
        if (!confirmedSaved(futureSponsorshipQuestion, "no") && !(permanent && aboutUS)) return;
        const exact = field.options.find(option => normalize(option) === normalize(completeFutureNo));
        if (exact) return { value: exact };
        // A single No-prefixed alternative that leaves future sponsorship
        // possible does not answer the confirmed now-or-future question.
        const supported = field.options.some(option => ["No", "I do not and will not require sponsorship at any point in the future in order to work in the US"].some(value => normalize(option) === normalize(value)));
        if (!supported) return;
      }
    }
    // A list that words it "Authorized" / "Not Authorized" (one employer's
    // Workday) is the same Yes and No.
    const said = screening.invert ? (answer === "Yes" ? "No" : "Yes") : answer;
    if (screening.field === "workAuthorization" && !screening.invert) {
      const worded = field.options.find((option) => said === "Yes" ? /^\s*authori[sz]ed\s*$/i.test(option) : /^\s*not authori[sz]ed\s*$/i.test(option));
      if (worded) return { value: worded };
    }
    return {
      value: said,
      choices: screening.field === "sponsorship" && !screening.invert && answer === "No" && aboutUS
        ? ["I do not and will not require sponsorship at any point in the future in order to work in the US"]
        // A list of statuses in sentences (a Greenhouse form, a report):
        // a citizen or permanent resident may work for any employer.
        : screening.field === "workAuthorization" && !screening.invert && said === "Yes" && permanent && aboutUS
          ? ["I am authorized to work in the United States for any employer", "Authorized to work in the United States for any employer"] : undefined,
    };
  }
  // How the applicant says their name, in their own spelling of it.
  if (/\b(pronunciation|pronounciation|phonetic)\b/.test(label) && profile.namePronunciation && !field.options.length)
    return { value: profile.namePronunciation };
  for (const [pattern, key] of [
    [/\bpronouns?\b/, "pronouns"],
    [/\bsexual orientation\b|^orientation$/, "sexualOrientation"],
    [/\btransgender\b/, "transgender"],
    // "Do you identify with a gender that is different to the gender assigned
    // to you at birth?" (Tailspin): the same saved
    // answer, asked without the word.
    [genderAtBirth, "transgender"],
  ] as const)
    if (pattern.test(label)) {
      const answer = canonicalAnswer(key, profile[key]);
      if (!answer) return;
      if (answer === "Decline") return { value: "Decline to answer", decline: true };
      return { value: answer, choices: choiceSynonyms[answer] };
    }
}

// Page rows of a repeated section paired with profile rows by what the page
// rows already say (a school, a major), as sites can pre-fill rows from a
// parsed resume in their own order. Rows with no evidence keep position.
export function historyRowMap(fields: Field[], profile: Profile) {
  const map = new Map<string, number>();
  for (const [collection, rows] of [
    ["education", profile.education],
    ["work", profile.work],
  ] as const) {
    const pageRows = new Map<number, Field[]>();
    for (const field of fields)
      if (
        (collection === "education"
          ? /education/
          : /work|experience|employment/
        ).test(normalize(field.section || ""))
      )
        pageRows.set(field.index || 0, [
          ...(pageRows.get(field.index || 0) || []),
          field,
        ]);
    if (pageRows.size < 2 || rows.length < 2) continue;
    const matches = (value: string, wanted: string) =>
      Boolean(value && wanted) &&
      (value === wanted || value.includes(wanted) || wanted.includes(value));
    const pairs: { page: number; row: number; score: number }[] = [];
    const saidBy = (pageFields: Field[], pattern: RegExp) =>
      pageFields
        .filter(
          (field) =>
            pattern.test(normalize(field.label)) && field.value && !field.siteValue,
        )
        .map((field) => normalize(field.value));
    // A value several page rows say tells none of them apart: the fill gave
    // both of a person's schools "Computer Science", the closest field a
    // site listed for one, and it then paired the first page row with the
    // school whose field that was (Workday).
    const sharedBy = (pattern: RegExp) => {
      const counts = new Map<string, number>();
      for (const pageFields of pageRows.values())
        for (const value of new Set(saidBy(pageFields, pattern)))
          counts.set(value, (counts.get(value) || 0) + 1);
      return new Set([...counts].filter(([, count]) => count > 1).map(([value]) => value));
    };
    const nameKey =
      collection === "education"
        ? /school|university|institution|college/
        : /company|employer|organization/;
    const detailKey =
      collection === "education" ? /major|discipline|field of study/ : /title|position/;
    const sharedNames = sharedBy(nameKey);
    const sharedDetails = sharedBy(detailKey);
    // The site's own guess of an employer (from a parsed resume) that names
    // exactly one saved row, on one page row only: weaker than the
    // applicant's entries, but the only evidence on a form the site filled
    // itself. UKG listed resume projects as jobs before the third job, and
    // the rows were paired in page order: a project took the third job.
    // Only where the site added rows: with as many as saved, page order
    // holds and its guesses are written over.
    const siteNames = new Map<string, number>();
    if (pageRows.size > rows.length) for (const pageFields of pageRows.values())
      for (const value of new Set(pageFields.filter((field) => field.siteValue && field.value && nameKey.test(normalize(field.label))).map((field) => normalize(field.value))))
        siteNames.set(value, (siteNames.get(value) || 0) + 1);
    // The site's own guess of a job title, as strictly: a parsed resume's
    // project is read as a job with a junk title ("Tech") and a junk or empty
    // company, but a real job it read keeps its title (UKG: the third job's
    // company was "OAuth"). Equal, or one holding the other at 8+ letters.
    const titleSaid = (value: string, wanted: string) =>
      Boolean(value && wanted) &&
      (value === wanted || (Math.min(value.length, wanted.length) >= 8 && (value.includes(wanted) || wanted.includes(value))));
    const siteTitles = new Map<string, number>();
    if (collection === "work" && pageRows.size > rows.length) for (const pageFields of pageRows.values())
      for (const value of new Set(pageFields.filter((field) => field.siteValue && field.value && detailKey.test(normalize(field.label))).map((field) => normalize(field.value))))
        siteTitles.set(value, (siteTitles.get(value) || 0) + 1);
    for (const [page, pageFields] of pageRows) {
      const guessedTitles = [...siteTitles].filter(([, count]) => count === 1).map(([value]) => value)
        .filter((value) => pageFields.some((field) => field.siteValue && detailKey.test(normalize(field.label)) && normalize(field.value) === value));
      // A site's guesses from a parsed resume are no evidence of which
      // profile row a page row holds; only the applicant's entries are.
      const said = (pattern: RegExp, shared: Set<string>) =>
        saidBy(pageFields, pattern).filter((value) => !shared.has(value));
      const names = said(nameKey, sharedNames);
      const details = said(detailKey, sharedDetails);
      const guessed = pageFields
        .filter((field) => field.siteValue && field.value && nameKey.test(normalize(field.label)))
        .map((field) => normalize(field.value))
        .filter((value) => siteNames.get(value) === 1);
      rows.forEach((row, index) => {
        const organization = normalize(row.organization);
        const score =
          (names.some((value) => matches(value, organization)) ? 2 : 0) +
          (!names.length && organization && guessed.includes(organization) &&
            rows.filter((other) => normalize(other.organization) === organization).length === 1 ? 1.5 : 0) +
          (details.some((value) =>
            matches(value, normalize(row.fieldOfStudy || row.title)),
          )
            ? 1
            : 0) +
          (!details.length && !guessed.includes(organization) && collection === "work" && guessedTitles.some((value) => titleSaid(value, normalize(row.title))) &&
            rows.filter((other) => titleSaid(normalize(row.title), normalize(other.title))).length === 1 ? 1 : 0);
        if (score) pairs.push({ page, row: index, score });
      });
    }
    if (!pairs.length) continue;
    const usedRows = new Set<number>();
    const usedPages = new Set<number>();
    for (const pair of pairs.sort((a, b) => b.score - a.score || a.page - b.page))
      if (!usedRows.has(pair.row) && !usedPages.has(pair.page)) {
        map.set(`${collection}:${pair.page}`, pair.row);
        usedRows.add(pair.row);
        usedPages.add(pair.page);
      }
    const freeRows = rows.map((_, index) => index).filter((index) => !usedRows.has(index));
    for (const page of [...pageRows.keys()].sort((a, b) => a - b))
      // Where the site added rows, one it filled that no saved job matches is
      // a resume entry it read as a job (a project): no saved job's by its
      // place in the list.
      if (collection === "work" && pageRows.size > rows.length && !usedPages.has(page) &&
          pageRows.get(page)!.some((field) => field.siteValue && field.value)) continue;
      else if (!usedPages.has(page) && freeRows.length)
        map.set(`${collection}:${page}`, freeRows.shift()!);
  }
  return map;
}

// A US school by its saved place: a row's country, or a state ending its
// location ("Tucson, AZ", "University Park, Pennsylvania").
function usSchool(row: Profile["education"][number]): boolean | undefined {
  if (row.country) return countryCode(geography, row.country) === "US";
  const region = row.state || row.location.split(",").at(-1)?.trim() || "";
  if (!region) return;
  const country = placeCountry(geography, { region });
  return country ? countryCode(geography, country) === "US" : undefined;
}

// A school list without the applicant's school, followed by a box for the
// name of one chosen as "Other" (JazzHR, one employer's form: the
// applicant asked for Other and the name): the list's Other, and the name.
// Of several Others ("US Based", "International"), the one for where the
// school is; when that cannot be told, both are left.
function otherSchool(fields: Field[], profile: Profile, answered: Set<string>): Proposal[] {
  const open = (field: Field) => !field.protected && (!field.value || field.siteValue);
  return fields.flatMap((field, index) => {
    if (!field.options.length || answered.has(field.id) || !open(field)) return [];
    const label = normalize(field.label);
    const leveled = label.match(/^(?:name of (?:the |your )?)?(?:school|university|college|institution)(?: name)? (?:for )?(?:your )?(undergraduate|bachelor s?|graduate(?: mba)?(?: phd)?|master s?) degree$/);
    const row = leveled
      ? rowAtLevel(profile, /^(undergraduate|bachelor)/.test(leveled[1]) ? "undergraduate" : "graduate")
      : schoolNameQuestion(field.label) && (!field.section || normalize(field.section) === label) ? profile.education[field.index || 0] : undefined;
    if (!row?.organization) return [];
    const named = fields.slice(index + 1, index + 3).find((next) =>
      /^(text|textbox)$/.test(next.kind) && !next.options.length &&
      /^if you (selected|chose|picked) other\b.*\b(name|school|university|college|institution)\b/.test(normalize(next.label)));
    // A list of schools after the question itself (SuccessFactors' "What
    // school are you currently attending?") has no box for a
    // name: its Other alone is the answer. A level of study's list keeps its box.
    if (leveled ? !named || !open(named) : named && !open(named)) return [];
    const others = field.options.filter((option) => /^other\b/.test(normalize(option)));
    const us = usSchool(row);
    const other = others.length === 1
      ? others[0]
      : us === undefined
        ? undefined
        : others.find((option) => (us ? /\b(us|u s|usa|united states|domestic)\b/ : /\b(international|outside|non us|foreign)\b/).test(normalize(option)));
    if (!other) return [];
    return [
      { fieldId: field.id, value: other, expectedValue: field.value, revision: field.revision, source: "confirmed-profile" as const },
      ...(named ? [{ fieldId: named.id, value: row.organization, expectedValue: named.value, revision: named.revision, source: "confirmed-profile" as const }] : []),
    ];
  });
}

// A form's "Education (Completed)" part asks for the highest level the
// applicant has graduated from and says to remove all others (iCIMS): the highest finished degree in its first row, never
// one still under way, and the rest of its rows are left.
const completedEducation = (field: Field) => {
  const section = normalize(field.section || "");
  return /education/.test(section) && /\bcompleted\b/.test(section);
};
function highestFinished(profile: Profile) {
  const thisMonth = currentMonth();
  const finished = profile.education.filter((row) => !row.current && /^\d{4}-\d{2}/.test(row.endDate) && row.endDate.slice(0, 7) <= thisMonth);
  const rank = (row: Profile["education"][number]) => levelRank[degreeLevel(row.title)] || 0;
  return finished.reduce<Profile["education"][number] | undefined>((best, row) => (!best || rank(row) > rank(best) ? row : best), undefined);
}

export function proposals(fields: Field[], profile: Profile): Proposal[] {
  if (!fields.some(completedEducation)) return proposalsFor(fields, profile);
  const top = highestFinished(profile);
  return [
    ...proposalsFor(fields.filter((field) => !completedEducation(field)), profile),
    ...proposalsFor(fields.filter(completedEducation), { ...profile, education: top ? [top] : [] }),
  ];
}

// A written answer to a start date split in three ("When are you available to
// start?: Month", Day, Year): "Immediately" or a date is written into the
// parts as the saved availability would be. Another answer is left.
export function startPartProposals(answer: string, field: Field, fields: Field[], profile: Profile): Proposal[] {
  if (!startDateMonth(field)) return [];
  const stem = field.label.replace(/\s*month\s*$/i, "");
  const parts = fields.filter((other) => !other.protected && !other.value.trim() && other.label.startsWith(stem));
  const us = answer.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/);
  const iso = answer.match(/\b\d{4}-\d{2}-\d{2}\b/);
  const date = iso ? iso[0] : us ? `${us[3]}-${us[1].padStart(2, "0")}-${us[2].padStart(2, "0")}` : undefined;
  const availableFrom = date || (/^\s*(available\s+)?(immediately|immediate|asap|as soon as possible|right away|now)\b/i.test(answer) ? "immediately" : undefined);
  if (!availableFrom) return [];
  return proposals(parts, { ...profile, availableFrom, answers: [] }).map((proposal) => ({ ...proposal, source: "confirmed-facts" as const }));
}

// An unticked box the profile answers No to ("Disabled Veteran" for a saved
// "not a veteran", "I am Hispanic or Latino." for a saved No) is answered as
// it stands, though no write is planned for it: the model was asked them
// and said No itself.
export function untickedNo(field: Field, profile: Profile): boolean {
  return field.kind === "checkbox" && !field.value && profileAnswer({ ...field, protected: false }, profile)?.value === "No";
}

function proposalsFor(fields: Field[], profile: Profile): Proposal[] {
  const found = ownProposals(fields, profile);
  const answered = new Set(found.map((proposal) => proposal.fieldId));
  return [...found, ...otherSchool(fields, profile, answered).filter((proposal) => !answered.has(proposal.fieldId))];
}

// Apple's Additional Files & Links: a link row's "Link" box, whose Category
// is LinkedIn Profile (or which holds a LinkedIn address), is the profile's
// LinkedIn; a link of another category is the applicant's own.
function supportLink(field: Field, fields: Field[], profile: Profile): Answer | undefined {
  if (normalize(field.label) !== "link" || !/\bfiles\b.*\blinks\b/.test(normalize(field.section || "")) || !profile.linkedin?.trim()) return;
  const category = fields.find((other) => other !== field && other.kind === "select" && normalize(other.label) === "category" &&
    other.section === field.section && (other.index || 0) === (field.index || 0));
  if (category?.value ? !/linkedin/i.test(`${category.valueText || ""} ${category.value}`) : !/linkedin\.com/i.test(field.value)) return;
  return { value: fullURL(profile.linkedin) };
}

const internshipSection = (section: string) => /\b(internships?|co ?ops?)\b/.test(section);
const internshipRow = (row: Profile["work"][number]) => internshipTitle(row.title);

// The saved jobs of a form that asks for internships apart from other work:
// which saved rows each section's cards take, in order. Undefined unless the
// form has both sections.
function internshipSplit(fields: Field[], profile: Profile) {
  const sections = new Set(fields.map((field) => normalize(field.section || "")).filter((section) => /work|experience|employment/.test(section) && !/education/.test(section)));
  if (![...sections].some(internshipSection) || ![...sections].some((section) => !internshipSection(section))) return;
  const indices = profile.work.map((_, index) => index);
  return { interns: indices.filter((index) => internshipRow(profile.work[index])), jobs: indices.filter((index) => !internshipRow(profile.work[index])) };
}

function ownProposals(fields: Field[], profile: Profile): Proposal[] {
  const rowMap = historyRowMap(fields, profile);
  // A form with an Internship section beside its Work one: each section's
  // cards are paired with its own saved rows, by what the cards already say
  // (the site prefills them from the account, in its own order) and else in
  // saved order.
  const split = internshipSplit(fields, profile);
  const workSection = (field: Field) => /work|experience|employment/.test(normalize(field.section || "")) && !/education/.test(normalize(field.section || ""));
  const splitMaps = split && {
    interns: historyRowMap(fields.filter((field) => workSection(field) && internshipSection(normalize(field.section || ""))), { ...profile, work: split.interns.map((index) => profile.work[index]) }),
    jobs: historyRowMap(fields.filter((field) => workSection(field) && !internshipSection(normalize(field.section || ""))), { ...profile, work: split.jobs.map((index) => profile.work[index]) }),
  };
  return fields.flatMap((original) => {
    const section = normalize(original.section || "");
    const collection = /education/.test(section)
      ? "education"
      : /work|experience|employment/.test(section)
        ? "work"
        : "";
    // A web address the site holds and calls invalid for want of its scheme
    // (Oracle's "Work and Education History Link 1" held the address its profile
    // import made, "linkedin.com/in/…"): the same address, given
    // its scheme.
    if (original.kind === "url" && original.invalid && original.value && !original.protected &&
        /^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(\/|$)/i.test(original.value.trim()) && !/^[a-z][a-z0-9+.-]*:/i.test(original.value.trim()))
      return [{ fieldId: original.id, value: `https://${original.value.trim()}`, expectedValue: original.value, revision: original.revision, source: "confirmed-profile" as const }];
    // A form with an Internship section beside its Work one (TikTok's
    // "Work Experience" and "Internship Experience" cards) takes the saved
    // internships there and the other jobs under Work, each in saved order:
    // by page number alone the first internship card took the first job.
    const which = split && splitMaps && collection === "work" ? (internshipSection(section) ? "interns" : "jobs") : undefined;
    let mapped: number | undefined;
    if (which) {
      const own = split![which];
      const pairs = splitMaps![which];
      const local = pairs.get(`work:${original.index || 0}`);
      // A card paired with no saved row while others were: none of its own.
      if (local === undefined && pairs.size) return [];
      mapped = local === undefined ? own[original.index || 0] ?? -1 : own[local] ?? -1;
    } else mapped = rowMap.get(`${collection}:${original.index || 0}`);
    if (mapped === -1) return [];
    // A page row paired with no saved row (a resume project the site listed
    // as a job) is answered from none: by its page number it took the saved
    // row of that number, another job's.
    if (mapped === undefined && collection && [...rowMap.keys()].some((key) => key.startsWith(`${collection}:`))) return [];
    // Answers come from the profile row paired with this page row.
    const field = mapped === undefined ? original : { ...original, index: mapped };
    // "If other, enter School Name" counts only beside a list set to Other,
    // which the site's rules choose when the list lacks the answer; written
    // beside a list holding the school, it reads as two answers (Expand
    // Energy).
    // "Please specify" beside a "How did you hear" list set to Other: where
    // the applicant heard of it (see hearAbout).
    // An address asked only if an earlier numbered question was Yes, "N/A"
    // otherwise (one employer's "If you answered "Yes" to question 1, please provide
    // your permanent address…", question 1 being "Are you currently enrolled
    // in a degree seeking program?").
    const conditional = conditionalAddress(field, fields, profile);
    if (conditional) {
      // A list searched for a major takes a shorter name of it too: "M.S. Data
      // Science, Analytics & Engineering (Human-Centered Applications)" as
      // "Data Science, Analytics & Engineering", then "Data Science".
      const plain = conditional.replace(/^(?:[A-Z]\.){1,3}\s*[A-Z]?\.?\s+(?=[A-Z])/, "").replace(/\s*\([^)]*\)\s*/g, " ").trim();
      // Lists join a major's parts with slashes: GlobalHR's Workday offers
      // "Data Science/Analytics".
      const parts = plain.split(/,| & | and /).map((part) => part.trim()).filter(Boolean);
      const forms = [plain, parts.slice(0, 2).join("/"), parts.join("/"), parts[0]];
      const choices = field.kind === "combobox" && conditional !== "N/A" ? [...new Set(forms)].filter((choice) => choice && choice !== conditional) : [];
      return [{ fieldId: field.id, value: conditional, ...(choices.length ? { choices } : {}), expectedValue: field.value, revision: field.revision, source: "confirmed-profile" as const }];
    }
    // A list asked only "If yes" to the question before it, that question
    // answered No: the list's N/A (Riot Games' "If yes, can you please
    // indicate the last month you worked for Tencent…", required, with "n/a"
    // before the months).
    const notApplicable = conditionalNotApplicable(field, fields);
    if (notApplicable) return [{ fieldId: field.id, ...notApplicable, expectedValue: field.value, revision: field.revision, source: "confirmed-profile" as const }];
    const spoken = spokenLanguage(field, fields, profile);
    if (spoken) return [{ fieldId: field.id, value: spoken.value, ...(spoken.choices ? { choices: spoken.choices } : {}), expectedValue: field.value, revision: field.revision, source: "confirmed-profile" as const }];
    const specified = hearAboutSpecify(field, fields, profile);
    if (specified) return [{ fieldId: field.id, value: specified, expectedValue: field.value, revision: field.revision, source: "confirmed-profile" as const }];
    if (/^if other\b/.test(normalize(field.label))) return [];
    // An optional home phone beside a mobile one the profile's number fills
    // (ADP's contact step: "Home Phone Number" and "Mobile Number" both read
    // as the phone): the number goes in the mobile one only.
    // Also when it holds a number already (an earlier fill's): the
    // applicant asked for it left alone.
    if (!field.required && /^home (phone|telephone)( number)?$/.test(normalize(field.label)) &&
        fields.some((other) => other !== field && /^(mobile|cell|cellular)( phone)?( number)?$/.test(normalize(other.label)))) return [];
    // One box of a "select all that apply" list is a choice, not a
    // question of its own: one employer's sanctions list had "Ordinarily a
    // resident of Russia or Belarus and not willing to relocate…" ticked as a
    // relocation question, and its follow-up's "U.S. citizen" as one of
    // citizenship. Such lists are read as what they are (see
    // listChoice); other legal lists, and those depending on an earlier
    // answer, are the applicant's.
    // A bare "Start Date" on a form that also has "End Date" boxes is a row's
    // (a job's, a school's), not when the applicant could start: Fabrikam's
    // job rows, their section not yet read, were each given today's date
    // over the start dates their site rule had typed.
    if (/^(start|from) date$/.test(normalize(field.label)) && !/\b(employment|experience|work|education|history)\b/.test(normalize(field.section || "")) &&
        fields.some((other) => /^(end|to) date$/.test(normalize(other.label))))
      return [];
    const choice = listChoice(field, profile) ?? techStackBox(field, fields, profile) ?? hearAbout(field, profile);
    if (choice === "leave") return [];
    if (
      field.protected ||
      // A box the site refused its value in is answered again, if the
      // answer is now another (below).
      (field.value && !field.siteValue && !field.invalid) ||
      /file|password|hidden/.test(field.kind)
    )
      return [];
    const special = choice || supportLink(field, fields, profile) || profileAnswer(field, profile);
    let answer: Answer | undefined =
      special ||
      (() => {
        const value = deterministicAnswer(field, profile);
        return value ? { value } : undefined;
      })();
    if (!answer?.value) {
      // A second line the site kept belongs to the address it kept, not to
      // the profile's, which has none: under the profile's street it is
      // wrong, so it is emptied.
      // A box named by its unit alone ("Apt/Flat#") is taken for that line
      // only beside a street the site kept that is not the profile's
      // (Oracle's Higher, "22 Mustang Dr" with "Apt 22").
      const unitOnly = /^(apt|apartment|flat|suite|unit)\b/.test(normalize(field.label));
      const keptSecondLine = Boolean(profile.address) && secondAddressLine.test(normalize(field.label)) &&
        (!unitOnly || fields.some((other) => other !== field && other.siteValue && firstAddressLine.test(normalize(other.label)) &&
          normalize(other.value) !== normalize(profile.address)));
      // A job the profile says was remote has no place: a city the site's
      // parser gave it is another job's ("Hyderabad" under a remote job,
      // one employer's iCIMS), so it is emptied.
      const section = normalize(field.section || "");
      const remotePlace = !/education/.test(section) && /experience|employment|work|job/.test(section) &&
        /^\s*remote\s*$/i.test(profile.work[field.index || 0]?.location || "") &&
        // Its Country and State lists too: "India" under a remote job, from
        // the same parse, is emptied to the list's blank entry.
        /^(city|(street )?address( line)?( 1| one)?|state|province|county|country|(zip|postal)( code)?( zip)?)$/.test(normalize(field.label));
      // A job still held has no end: a month and year the site's parser gave
      // it ("Present" read as this month, UKG) are emptied.
      const job = /experience|employment|work|job/.test(section) && !/education/.test(section) ? profile.work[field.index || 0] : undefined;
      const heldEnd = Boolean(job?.organization) && !job?.endDate &&
        /^(to|end)( date)?( (month|year))?$|^(month|year) (to|ended)$/.test(normalize(field.label));
      if (!field.siteValue || !(keptSecondLine || remotePlace || heldEnd)) return [];
      answer = { value: "" };
    }
    if (
      !special &&
      (field.kind === "combobox" || field.options.length > 0) &&
      (/education/.test(normalize(field.section || "")) || schoolNameQuestion(field.label) || /^(degree|major|discipline|field of study)$/.test(normalize(field.label)))
    )
      answer = {
        ...answer,
        choices: /^degree$/.test(normalize(field.label))
          ? degreeAliases(answer.value)
          : schoolNameQuestion(field.label)
            ? schoolChoices(profile.education[field.index || 0] || { organization: answer.value, location: "" })
            : nameVariants(answer.value),
      };
    // Oracle's phone prefix list reads "+1 (United States)": no option is the
    // country alone, and the typed country left the number's prefix invalid.
    // One pattern with the rule above: Eightfold's second list, "Country
    // Phone Code", got the country alone and matched none of its options.
    if (!special && /combobox|select/.test(field.kind) && phoneCodeQuestion.test(normalize(field.label))) {
      const phone = phoneParts(profile);
      const residence = countryCode(geography, profile.country);
      const code = phone.code || ((dialCountry(phone.code, residence) || residence) ? dialCodes[dialCountry(phone.code, residence) || residence!] : undefined);
      // The country's other names stay: Eightfold lists "🇺🇸 (+1) United
      // States of America" for the profile's "United States".
      if (code) answer = { ...answer, choices: [...new Set([`${code} (${answer.value})`, code, ...(answer.choices || []), ...countryNames(answer.value)])] };
    }
    // Oracle's Address Line 1 is a search box listing whole addresses
    // ("100 EAST MILL WAY, FLAGSTAFF, ARIZONA"): the street with the city
    // and state beside it picks the listing, the street alone any listing.
    if (field.kind === "combobox" && !field.options.length && !special && firstAddressLine.test(normalize(field.label)) &&
        answer.value === profile.address && profile.city) {
      const region = findRegion(geography, profile.state, profile.country);
      const states = [...new Set([profile.state, ...(region?.names || [])].filter(Boolean))];
      const places = states.length ? states : [""];
      answer = {
        ...answer,
        choices: [...new Set([...(answer.choices || []),
          ...places.flatMap((state) => [
            [profile.address, profile.city, state].filter(Boolean).join(", "),
            [profile.address, profile.city, state, profile.postalCode].filter(Boolean).join(", "),
            [profile.address, profile.city, state, profile.postalCode, profile.country].filter(Boolean).join(", "),
          ])])],
      };
    }
    // A list that shows its options only once opened is given the standing
    // question's wordings too, to pick by there.
    if (!field.options.length && !special && /combobox|listbox|select/.test(field.kind)) {
      const standing = standingAnswer(field, profile);
      if (standing?.choices?.length) answer = { ...answer, choices: [...new Set([...(answer.choices || []), ...standing.choices])] };
    }
    // What the field asks, so a list worded in sentences is read against it
    // (plainStance, answers.ts).
    const question = `${field.question || ""} ${field.label}`.trim();
    // A saved answer naming several values ("Other Program; Computer Science"):
    // the first is the value, the rest follow it on a field that takes
    // several picks (also), or are other wordings for one that takes a single
    // pick (choices). Its options read or not: the fill reads a list's options
    // before proposing, and the live list (35 read) got only its first value.
    let also: string[] | undefined;
    const joined = answer.value;
    if (field.kind === "combobox" && !special && !answer.choices?.length && joined?.includes(";") &&
        profile.answers.some((saved) => normalize(saved.question) === normalize(field.label) && saved.answer === joined)) {
      const values = joined.split(";").map((part) => part.trim()).filter(Boolean);
      if (values.length > 1) {
        answer = { ...answer, value: values[0], choices: values.slice(1) };
        also = values.slice(1);
      }
    }
    // An emptied list (answer "") takes its blank entry, which is no option.
    if (field.options.length && answer.value !== "") {
      let option: string | undefined;
      let refused = false;
      try {
        option = pickOption({ ...answer, question }, field.options, (o) => o);
      } catch {
        refused = true;
      }
      // A saved answer worded as this very question ("Military status": No)
      // that no option says outright is read as its standing question,
      // which knows how lists word it ("No Military", an employer).
      const standing = !option && !special ? standingAnswer(field, profile) : undefined;
      if (standing)
        try {
          option = pickOption({ ...standing, question }, field.options, (o) => o);
        } catch {
          /* still none */
        }
      if (refused && !option) return [];
      // A list too long to be sent whole is matched on the page instead,
      // against every option, with the same rules.
      if (!option && !((field.optionCount || 0) > field.options.length)) return [];
      if (option) answer = { value: option };
    }
    // A web address box (type url) takes a scheme: the profile's "linkedin.com/in/…"
    // was refused as written ("Work and Education History Link 1", Oracle's
    // wingtip form).
    if (field.kind === "url" && /^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(\/|$)/i.test(answer.value) && !/^[a-z][a-z0-9+.-]*:/i.test(answer.value))
      answer = { ...answer, value: `https://${answer.value}` };
    // An unchecked box already says No; writing it again changes nothing.
    if (field.kind === "checkbox" && answer.value === "No" && !field.value) return [];
    // The value the site refused is not written again.
    if (field.invalid && field.value && !field.siteValue && normalize(answer.value) === normalize(field.value)) return [];
    // A value the site pre-filled is replaced only when it differs, from the
    // answer and from every wording of it ("Masters" for "Masters of
    // Science", an employer).
    // (Not a list the site calls invalid: Oracle's cx-select shows text typed
    // into it and refuses it until an entry is picked.)
    if (field.siteValue && !(field.kind === "combobox" && field.invalid) && [answer.value, ...(answer.choices || [])].some((wording) => normalize(wording) === normalize(field.value)))
      return [];
    // A street a search listed in other words (iCIMS' "100 East Mill Way"
    // for "100 E. Mill Way") is the saved street: searched again, it was
    // picked again every pass.
    if (field.siteValue && firstAddressLine.test(normalize(field.label)) && answer.value === profile.address && sameStreet(field.value, answer.value))
      return [];
    const basis = answerBasis(field, answer.value, profile);
    return [
      {
        fieldId: field.id,
        ...answer,
        ...(also ? { also } : {}),
        question,
        expectedValue: field.value,
        revision: field.revision,
        source: "confirmed-profile" as const,
        ...(basis ? { basis } : {}),
      },
    ];
  });
}

// The profile fact a value came from, for the card's Filled list (the
// applicant asked which fact had answered a question): a saved answer to
// the same question, else the profile detail holding that value, else the
// topic the question was read as.
const basisLabels: Record<string, string> = {
  firstName: "First name", lastName: "Last name", preferredName: "Preferred name", email: "Email", phone: "Phone",
  address: "Address", addressLine2: "Address line 2", city: "City", state: "State", postalCode: "Postal code", country: "Country",
  linkedin: "LinkedIn", github: "GitHub", website: "Website", currentCompany: "Current company", veteranStatus: "Veteran status",
  disabilityStatus: "Disability status", gender: "Gender", ethnicity: "Race or ethnicity", age18OrOlder: "18 or older",
  willingToRelocate: "Willing to relocate", pronouns: "Pronouns",
};
export function answerBasis(field: Pick<Field, "label">, value: string, profile: Profile): string | undefined {
  const topic = questionTopic(field.label);
  const said = normalize(value);
  const saved = profile.answers.find((entry) => normalize(entry.question) === normalize(field.label)) ||
    (topic ? profile.answers.find((entry) => questionTopic(entry.question) === topic) : undefined);
  // Only a saved answer the value agrees with: one saved since, saying
  // otherwise, is not what an older write came from (fixer-review #52).
  if (saved && sameAnswer(value, saved.answer)) return `Saved answer: ${saved.question.slice(0, 120)} → ${saved.answer.slice(0, 60)}`;
  if (accommodationNeedQuestion({ ...field, kind: "select" } as Field) && said === "no" && profile.disabilityStatus) return `Profile: Disability status (${profile.disabilityStatus})`;
  // A bare Yes or No names no profile detail: "Yes" matched "18 or older"
  // for an accommodations question (the applicant, 2026-12-14).
  if (/^(yes|no|true|false)$/.test(said)) return topic ? `Profile: ${topic.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase()}` : undefined;
  for (const [key, label] of Object.entries(basisLabels)) {
    const held = (profile as unknown as Record<string, unknown>)[key];
    if (typeof held === "string" && held.trim() && normalize(held) === said) return `Profile: ${label}`;
  }
  if (topic === "start" && profile.availableFrom) return `Profile: Available from (${profile.availableFrom})`;
  if (topic === "priorEmployment" && profile.neverWorkedForApplyingCompanies) return "Profile: never worked for a company applied to";
  if (topic) return `Profile: ${topic.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase()}`;
  return undefined;
}
// The access to ask Chrome for when a page at this origin is to be read: its
// whole site. One application crosses hosts of one site (a posting on www,
// the apply steps on another host, a frame on a third), and each asked for
// separately is a prompt per page. Hosts that many unrelated sites share, and
// addresses with no site to speak of, are asked for alone.
const sharedHosts = /(^|\.)(github\.io|herokuapp\.com|vercel\.app|netlify\.app|web\.app|pages\.dev|azurewebsites\.net|appspot\.com|amazonaws\.com|cloudfront\.net)$/;
export function accessPattern(origin: string): string {
  const url = new URL(origin);
  const labels = url.hostname.split(".");
  const own = `${url.origin}/*`;
  if (url.port || labels.length < 2 || /^[\d.]+$/.test(url.hostname) || url.hostname.includes(":") || sharedHosts.test(url.hostname))
    return own;
  // "example.co.uk" is a site; "co.uk" is not.
  const compound = labels.at(-1)!.length === 2 && /^(co|com|org|net|ac|gov|edu)$/.test(labels.at(-2)!);
  const keep = compound ? 3 : 2;
  if (labels.length < keep) return own;
  return `${url.protocol}//*.${labels.slice(-keep).join(".")}/*`;
}
// Sites whose terms forbid tools that automate activity on them (an employer,
// Indeed). Their pages are read and answers drafted for the applicant to
// copy; nothing is ever written, chosen, uploaded or clicked there.
export const DRAFT_ONLY_NOTE =
  "This site does not allow tools to fill its forms. Application Lane drafts here and you enter the answers yourself.";
export function draftOnlySite(url: string | undefined): boolean {
  try {
    return /(^|\.)(linkedin|indeed)\.com$/.test(new URL(url || "").hostname);
  } catch {
    return false;
  }
}
// Where an application page's posting probably is: the same address without
// the trailing /apply or /application (Workable's /j/ID/apply, Lever's
// /company/ID/apply, Ashby's /jobs/ID/application). A link queued from the
// command line is the application page, and nothing on it names the posting
// (one employer's: "The job posting could not be read").
export function postingGuess(raw: string): string | undefined {
  try {
    const url = new URL(raw);
    if (!/^https?:$/.test(url.protocol)) return;
    // A careers site that applies at /careers/apply?pid=<id> shows the job
    // at /careers/job/<id> (Microsoft's).
    const pid = url.searchParams.get("pid");
    if (/\/careers\/apply\/?$/i.test(url.pathname) && pid && /^\d{6,}$/.test(pid))
      return `${url.origin}${url.pathname.replace(/\/apply\/?$/i, "")}/job/${pid}`;
    // Paylocity applies at /Recruiting/Jobs/Apply/<id> and shows the job at
    // /Recruiting/Jobs/Details/<id>.
    const paylocity = /(^|\.)paylocity\.com$/.test(url.hostname) && url.pathname.match(/^(.*\/Jobs)\/Apply\/(\d+)\/?$/i);
    if (paylocity) return `${url.origin}${paylocity[1]}/Details/${paylocity[2]}`;
    const path = url.pathname.replace(/\/(apply|application)\/?$/i, "");
    if (path === url.pathname || path.replace(/\//g, "").length < 2) return;
    url.pathname = path;
    url.search = "";
    url.hash = "";
    return url.href;
  } catch {
    return;
  }
}
// One Workday opening has several addresses: each career site of the tenant
// (/en-US/UR/job/… and /search/job/…), with "/apply" or without, and the
// requisition with a posting suffix ("_2642721-1") or none. one employer's internship
// was queued twice from two of them. The tenant's host and the
// requisition name the opening.
export function workdayOpening(raw: string): string | undefined {
  try {
    const url = new URL(raw);
    if (!/\.(myworkdayjobs|myworkdaysite)\.com$/i.test(url.hostname)) return;
    const match = /\/(?:job|details)\/(?:[^/]+\/)*[^/]*_([A-Za-z0-9]+(?:-[A-Za-z0-9]+)*?)(?:-\d{1,2})?(?:\/(?:apply|application)(?:\/[^/]*)?)?\/?$/i.exec(url.pathname);
    return match ? `${url.hostname.toLowerCase()}#${match[1].toLowerCase()}` : undefined;
  } catch {
    return;
  }
}
// Whether two addresses are one opening: the same page, or one Workday
// requisition (workdayOpening).
export function sameOpening(a: string, b: string): boolean {
  try {
    if (canonicalURL(a) === canonicalURL(b)) return true;
  } catch {
    return false;
  }
  const opening = workdayOpening(a);
  return opening !== undefined && opening === workdayOpening(b);
}
// A job link that sends anyone not signed in to a sign-in page, when the same
// job is public at another address: ADP Workforce Now's short link
// (/job?cid=…&jobId=…) opens ADP's employee sign-in; its career center shows
// the job to everyone.
export function publicPostingUrl(raw: string): string {
  try {
    const url = new URL(raw);
    const cid = url.searchParams.get("cid");
    const jobId = url.searchParams.get("jobId");
    if (/^workforcenow\.adp\.com$/i.test(url.hostname) && /^\/job\/?$/i.test(url.pathname) && cid && jobId)
      return canonicalURL(`https://workforcenow.adp.com/mascsr/default/mdf/recruitment/recruitment.html?cid=${encodeURIComponent(cid)}&jobId=${encodeURIComponent(jobId)}&lang=en_US`);
    // ns2cloud HCM (SuccessFactors): the application page (/portalcareer) and
    // the public posting (/career) are told apart by path alone; both carry
    // the posting's own _s.crb. Its encoded value is kept as it was written.
    if (/(^|\.)ns2cloud\.com$/i.test(url.hostname) && /^\/portalcareer\/?$/i.test(url.pathname) && url.searchParams.get("_s.crb"))
      return `${url.origin}/career?_s.crb=${/[?&]_s\.crb=([^&]*)/.exec(url.search)![1]}`;
    // UKG Pro's application page and its sign-in (AuthCode/Register, with the
    // application page in the state's returnUrl) both stand for the job's
    // public OpportunityDetail page.
    if (/(^|\.)ultipro\.com$/i.test(url.hostname)) {
      let path = url.pathname;
      let id = url.searchParams.get("opportunityId");
      if (/\/AuthCode\//i.test(path)) {
        const back = /(?:^|[&|])returnUrl=([^&|]*)/i.exec(url.searchParams.get("state") || "")?.[1];
        if (back) {
          const target = new URL(decodeURIComponent(back), url.origin);
          path = target.pathname;
          id = target.searchParams.get("opportunityId");
        }
      }
      const board = /^(\/[^/]+\/JobBoard\/[0-9a-f-]{36})\/Opportunity(?:Apply|Detail)\/?$/i.exec(path);
      if (board && id) return `${url.origin}${board[1]}/OpportunityDetail?opportunityId=${encodeURIComponent(id)}`;
    }
  } catch {
    // Not a URL: canonicalURL reports it.
  }
  return raw;
}
export function canonicalURL(raw: string): string {
  const url = new URL(raw);
  if (
    !["https:", "http:"].includes(url.protocol) ||
    url.username ||
    url.password
  )
    throw new Error("Use an HTTP(S) application URL without credentials.");
  for (const key of [...url.searchParams.keys()])
    if (/^(utm_|ref$|source$|gh_src$)/i.test(key)) url.searchParams.delete(key);
  url.searchParams.sort();
  return url.href;
}

// The applicant's years of work: the months the profile's jobs cover, each
// month once however many jobs share it, up to this month.
function totalWorkYears(profile: Profile): number | undefined {
  const now = currentMonth();
  const months = new Set<string>();
  for (const row of profile.work) {
    const start = /^\d{4}-\d{2}/.test(row.startDate || "") ? row.startDate.slice(0, 7) : "";
    const end = /^\d{4}-\d{2}/.test(row.endDate || "") ? row.endDate.slice(0, 7) : row.current || !row.endDate ? now : "";
    if (!start || !end) continue;
    let [year, month] = start.split("-").map(Number);
    for (let guard = 0; guard < 720; guard++) {
      const key = `${year}-${String(month).padStart(2, "0")}`;
      if (key > end || key > now) break;
      months.add(key);
      month++;
      if (month > 12) (month = 1), year++;
    }
  }
  return months.size ? Math.round((months.size / 12) * 10) / 10 : undefined;
}

// Places under U.S. sanctions that such lists name.
const sanctionedPlaces = /\b(cuba|iran|north korea|syria|russia|belarus|crimea|donetsk|luhansk|zaporizhzhia|kherson|venezuela)\b/;
const sanctionedCodes = new Set(["CU", "IR", "KP", "SY", "RU", "BY", "VE"]);
// Whether the applicant is tied to a sanctioned place by citizenship or
// residence; undefined when the profile does not say where they live and
// what they are a citizen of.
function sanctionedTie(profile: Profile): boolean | undefined {
  const citizenships = (profile.citizenships || []).map((code) => String(code).toUpperCase());
  const places = [profile.country || "", ...(profile.workAuthorization || []).map((entry) => (typeof entry === "string" ? entry : entry.country || ""))];
  if (!profile.country || !citizenships.length) return undefined;
  if (citizenships.some((code) => sanctionedCodes.has(code) || sanctionedPlaces.test(normalize(code)))) return true;
  return places.some((place) => sanctionedCodes.has(place.toUpperCase()) || sanctionedPlaces.test(normalize(place)));
}

// One box of a "select all that apply" list about sanctions or export
// control: for an applicant with no tie to a sanctioned place, only "None
// of the above" is theirs, and in the follow-up asked only of those who
// chose something else, only its "Not applicable". "leave" for a box that
// is not the fill's to tick or clear; undefined for a box of any other list.
// Whether the fill answers this box's list itself (see listChoice).
export function listAnswered(field: Field, profile: Profile): boolean {
  const choice = listChoice(field, profile);
  return Boolean(choice && choice !== "leave");
}
function listChoice(field: Field, profile: Profile): Answer | "leave" | undefined {
  if (field.kind !== "checkbox" || !field.question) return undefined;
  const asked = normalize(field.question);
  const option = normalize(field.label.startsWith(field.question) ? field.label.slice(field.question.length) : field.label);
  const sanctions = /\b(sanction\w*|export control\w*|embargo\w*)\b/.test(asked);
  const afterNone = /\bother than\b.{0,12}\bnone of the above\b/.test(asked);
  if (sanctions || afterNone) {
    if (sanctionedTie(profile) !== false) return "leave";
    const none = afterNone
      ? /\bnot applicable\b|\bselected none of the above\b/.test(option)
      : /^none of (the above|these)\b/.test(option);
    // Every other box unticked: one an earlier fill ticked by mistake, or
    // the site parsed, is cleared (an applicant's own tick is locked).
    return { value: none ? "Yes" : "No" };
  }
  if (legalQuestion(field.question) || /\b(prior|previous|above) question\b|\bif you (selected|answered|chose|checked)\b/.test(asked)) return "leave";
  return undefined;
}

// A site's name for a skill, as the profile would write it. Conservative:
// only well-known renamings, and "Version Control" only for a profile with Git.
const skillAliases: Record<string, string[]> = {
  python: ["python programming"],
  "c#": ["microsoft c sharp", "microsoft c-sharp", "csharp", "c sharp"],
  javascript: ["java script"],
  css: ["cascading style sheets"],
  html: ["hypertext markup language"],
  c: ["c programming language", "c programming"],
  git: ["version control"],
  "rest apis": ["api", "apis", "rest api", "restful apis"],
  "deep learning": ["dl"],
  "machine learning": ["ml"],
  "natural language processing": ["nlp"],
  "data modeling": ["data modelling"],
};
function skillKey(name: string): string {
  return name.toLowerCase().replace(/c#/g, "c sharp").replace(/[^a-z0-9+ ]+/g, " ").replace(/\s+/g, " ").trim();
}
function skillLevel(profile: Profile, asked: string): number | undefined {
  if (!profile.fillSkillLevels) return undefined;
  const wanted = skillKey(asked.replace(/\s+skill proficiency levels?$/i, ""));
  for (const [skill, level] of Object.entries(profile.skillLevels || {})) {
    if (!profile.skills.includes(skill)) continue;
    const own = skillKey(skill);
    // "Augmented Reality (AR)" is the skill a gauge names "Augmented Reality".
    if (own === wanted || skillKey(skill.replace(/\s*\([^)]*\)\s*$/, "")) === wanted) return level;
    const aliases = Object.entries(skillAliases).find(([name]) => skillKey(name) === own)?.[1] || [];
    if (aliases.some((alias) => skillKey(alias) === wanted)) return level;
  }
  return undefined;
}

// "What technology stack do you have experience with?" as one box per
// option: a box is ticked when one of its names (split on "," "/" "and") is
// a profile skill, else left clear. Only when some option of the list is.
const techQuestion = /\b(technolog\w*|tech stack|programming languages?|languages?|tools?|frameworks?|skills?)\b.*\b(experience|proficien\w*|familiar\w*|used|work with|worked with|comfortable)\b|\b(experience|proficien\w*|familiar\w*|comfortable)\b.*\b(technolog\w*|tech stack|programming languages?|tools?|frameworks?|skills?)\b|^(tech stack|technolog\w+|technical skills)\b/;
function techStackBox(field: Field, fields: Field[], profile: Profile): Answer | undefined {
  if (field.kind !== "checkbox" || !field.question || !profile.skills.length) return undefined;
  if (!techQuestion.test(normalize(field.question)) || /\blanguages? (do you|are you|you) (speak|fluent)/.test(normalize(field.question))) return undefined;
  const skills = profile.skills.map((skill) => skill.trim().toLowerCase()).filter(Boolean);
  const optionOf = (box: Field) => (box.label.startsWith(box.question!) ? box.label.slice(box.question!.length) : box.label).replace(/^\s*:\s*/, "").trim();
  const names = (option: string) => option.toLowerCase().split(/\s*,\s*|\s*\/\s*|\s+and\s+/).map((name) => name.trim()).filter(Boolean);
  const has = (option: string) => names(option).some((name) =>
    skills.includes(name) || (/^\.net$/.test(name) && skills.some((skill) => /(^|[^a-z0-9])\.net\b/.test(skill) || /\basp\.net\b/.test(skill))));
  const group = fields.filter((other) => other.kind === "checkbox" && other.question === field.question);
  if (!group.some((box) => has(optionOf(box)))) return undefined;
  return { value: has(optionOf(field)) ? "Yes" : "No" };
}

// How the applicant heard of an opening: their own sources
// ("Where you hear about jobs" in the profile), else Application Lane, which
// a list names under its Other, with the name in the box beside it.
export const HEARD_DEFAULT = "Application Lane";
const jobBoards = ["Job Board", "Job Boards", "Online Job Board", "Internet Job Board", "Job Board/Website"];
const hearQuestion = /\bhow did you (first )?(hear|learn|find out|come to know) (about|of)\b|\bhow you (first )?(heard|learned|found out|came to know) (about|of)\b|\bwhere did you (first )?(hear|learn|find out|see|find)\b|\bhow did you (find|discover|come across)\b|^(source|referral source|recruitment source|candidate source|application source|application source type|how did you hear)$/;
const discoverQuestion = /\b(?:which|what|name the|enter the|provide the|indicate the) (?:job board|job site|recruiting website|recruitment channel|website or job board)\b|\b(?:where|which channel) (?:you found|you discovered|brought you to|led you to) (?:this|the) (?:opening|opportunity|role|position|job)\b/;
const referralPerson = /\b(?:referred|referral from|(?:employee )?referral name|referrer(?: s)? name|(?:referral|referrer).{0,25}(?:enter|provide|specify) (?:their |the )?name)\b/;
const boardOrPerson = /\b(?:job board|job site|website) or (?:an? |the )?(?:employee referral(?: name)?|referrer(?: s)? name)\b|\b(?:employee referral(?: name)?|referrer(?: s)? name) or (?:an? |the )?(?:job board|job site|website)\b/;

export function personReferralQuestion(label: string): boolean {
  const asked = normalize(label);
  if (!referralPerson.test(asked)) return false;
  // A discovery question can accept a board or a referrer. Apply the
  // exception only when there is a discovery question and a choice of sources.
  return !((hearQuestion.test(asked) || discoverQuestion.test(asked)) && boardOrPerson.test(asked));
}

// Broader topic detection scopes evidence for AI. The direct fill keeps its
// existing wording rules and can leave unfamiliar versions to the model.
export function jobDiscoveryQuestion(label: string): boolean {
  const asked = normalize(label);
  return (hearQuestion.test(asked) || discoverQuestion.test(asked)) && !personReferralQuestion(label);
}

export function heardSources(profile: Profile): string[] {
  const people = new Set((profile.references || []).map((reference) => normalize(reference.name || "")).filter(Boolean));
  const own = (profile.referralSource || []).map((source) => source.trim()).filter((source) => source && !people.has(normalize(source)));
  return own.length ? own : [HEARD_DEFAULT];
}

export function mentionsJobSource(value: string, sources: string[]): boolean {
  const text = ` ${normalize(value)} `;
  return sources.some((source) => {
    const name = normalize(source);
    return name && text.includes(` ${name} `);
  });
}

function hearAbout(field: Field, profile: Profile): Answer | "leave" | undefined {
  const asked = field.question || field.label;
  if (!hearQuestion.test(normalize(asked)) || personReferralQuestion(asked)) return undefined;
  return jobSourceAnswer(field, profile);
}

export function jobSourceAnswer(field: Field, profile: Profile): Answer | "leave" | undefined {
  const sources = heardSources(profile);
  const fallback = sources.includes(HEARD_DEFAULT);
  // Riot Games' Greenhouse form names its Other "None of the above /
  // Other", and the list was left for no option matching.
  const others = ["Other", "Other (please specify)", "Other - please specify", "Other (Please Specify)", "Others", "None of the above / Other", "Other / None of the above",
    // Adatum's list: the applicant picked it.
    "Source not in list", "Not in list", "Not listed", "Source not listed", "Not listed above",
    // A list with no plain Other, only "Other Job Board" (an Avature form).
    "Other Job Board", "Other Job Site", "Other Website",
    // iCIMS lists each source under its heading, with no plain Other: "Job
    // Board - Other", "Social Networking - Other" (one employer's).
    "Job Board - Other", "Job Board – Other", "Job Boards - Other", "Online Job Board - Other",
    // A list with no Other of any kind (one employer's iCIMS: Advertisement,
    // Career Fair, …, Job Board, Other Event, Social Media): its Job Board,
    // the applicant's choice, with the name in the box beside it.
    ...jobBoards];
  // One box of a "select all that apply" list: the applicant's source, or Other.
  if (field.kind === "checkbox" && field.question) {
    const option = normalize(field.label.startsWith(field.question) ? field.label.slice(field.question.length) : field.label);
    const ours = sources.some((source) => normalize(source) === option) || (fallback && /^others?\b/.test(option));
    return ours ? { value: "Yes" } : "leave";
  }
  if (field.kind === "checkbox" || field.kind === "radio" && !field.options.length) return undefined;
  // A box to type in takes the source as written.
  if (!field.options.length && /^(text|textarea)$/.test(field.kind)) return { value: sources[0] };
  return { value: sources[0], choices: [...sources.slice(1), ...(fallback ? others : [])] };
}
// "If you answered "Yes" to question N, please provide your (permanent)
// address. If you did not answer "Yes", please enter "N/A".": the full address
// when question N of the form (its Nth question, counted from the first a
// Yes or No answers) says Yes, "N/A" when it says No, else nothing.
function conditionalAddress(field: Field, fields: Field[], profile: Profile): string | undefined {
  if (!/^(text|textarea|combobox)$/.test(field.kind) || field.value) return undefined;
  const label = normalize(field.label);
  const asked = label.match(/^if you answered yes to question (\d+) please (?:provide|enter|list) your (?:permanent |home |current |mailing )?(address|major|field of study|area of study)\b.*\bn a\b/);
  if (!asked) return undefined;
  const questions = fields.filter((other) => other !== field && /^(yes|no)$/i.test(other.value.trim()) && !/^(language|settings)selectorbutton$/i.test(other.label));
  const answer = questions[Number(asked[1]) - 1]?.value.trim().toLowerCase();
  if (answer === "no") return "N/A";
  if (answer !== "yes") return undefined;
  if (field.kind === "combobox" && asked[2] === "address") return undefined;
  // Its major asked the same way (GlobalHR's Workday): question 1 asks whether the applicant is in a degree
  // program, so the major is the program still under way, else the latest.
  if (asked[2] !== "address") {
    const thisMonth = currentMonth();
    const rows = profile.education.filter((row) => row.fieldOfStudy);
    const ongoing = rows.find((row) => row.current || (/^\d{4}-\d{2}/.test(row.endDate) && row.endDate.slice(0, 7) >= thisMonth));
    return (ongoing || [...rows].sort((a, b) => (a.endDate || "").localeCompare(b.endDate || "")).at(-1))?.fieldOfStudy || undefined;
  }
  const street = [profile.address, profile.addressLine2].filter(Boolean).join(", ");
  const region = [profile.state, profile.postalCode].filter(Boolean).join(" ");
  const parts = [street, profile.city, region, profile.country].filter(Boolean);
  return street && profile.city ? parts.join(", ") : undefined;
}
// "If yes, …" as a list, after a question answered No: the list's N/A-like
// option, never one of its real answers (a month, a name). Follow-ups to the
// same question in between are passed over; any other question before it,
// or one not answered, leaves the list alone.
const notApplicableChoices = ["N/A", "Not applicable", "None", "Not Applicable (N/A)", "N/A - Not applicable"];
// A box written in says itself what a No takes: Oracle's "If your response
// above is “Yes”, what type of sponsorship do you require? If no, please
// type N/A.", required, after sponsorship answered No.
function conditionalNotApplicable(field: Field, fields: Field[]): { value: string; choices: string[] } | undefined {
  if (field.value || field.protected) return undefined;
  const asked = normalize(field.question || field.label);
  const typed = /^(text|textarea)$/.test(field.kind) && !field.options.length;
  if (!typed && !/^(combobox|select|radio)$/.test(field.kind)) return undefined;
  if (typed
    ? !(/^if (yes|so|your (response|answer)( (above|to the (previous|above|prior) question))? (is|was) yes)\b/.test(asked) &&
      /\bif (no|not)\b,? (please )?(type|enter|write|put|input|indicate)( in)? n a$/.test(asked))
    : !/^if (yes|so)\b/.test(asked)) return undefined;
  const at = fields.indexOf(field);
  const before = fields.slice(0, Math.max(0, at)).reverse().find((other) => !/^if\b/.test(normalize(other.question || other.label)));
  if (!before || !/^no$/i.test(before.value.trim())) return undefined;
  if (typed) return { value: "N/A", choices: [] };
  const offered = field.options.length
    ? field.options.filter((option) => notApplicableChoices.some((choice) => normalize(choice) === normalize(option)))
    : notApplicableChoices;
  return offered.length ? { value: offered[0], choices: offered.slice(1) } : undefined;
}
// The box beside a "How did you hear" list that asks to name the source
// once the list says Other.
// SmartRecruiters' language pair: "Please type in a language that you speak", then "Select your
// level" beside it. The profile's first language, and how well.
function spokenLanguage(field: Field, fields: Field[], profile: Profile): { value: string; choices?: string[] } | undefined {
  if (field.value) return undefined;
  const languages = profileLanguages(profile.languages);
  if (!languages.length) return undefined;
  const asksLanguage = (label: string) => /^(please )?(type|enter|write|list|name)( in)? an?( other)? language (that )?you (speak|know)$/.test(normalize(label));
  if (asksLanguage(field.label) && /^(text|textbox)$/.test(field.kind) && !field.options.length) return { value: languages[0].language };
  const at = fields.indexOf(field);
  if (/^(select |choose )?(your )?(language |proficiency )?level$/.test(normalize(field.label)) && at > 0 && asksLanguage(fields[at - 1].label) && languages[0].level) {
    const choices = levelChoices(languages[0].level);
    return { value: choices[0], choices };
  }
  return undefined;
}
function hearAboutSpecify(field: Field, fields: Field[], profile: Profile): string | undefined {
  if (field.value) return undefined;
  // A list in its place, naming the source within the one chosen: after
  // "Job Board", one employer's iCIMS asks "Please specify" from CareerBuilder,
  // GitHub, …, "Other Job Board". Application Lane is under its Other.
  if (/^(select|combobox)$/.test(field.kind) && field.options.length && /\bplease specify\b|^specify\b/.test(normalize(field.label))) {
    const at = fields.indexOf(field);
    const before = fields.slice(Math.max(0, at - 3), at).reverse().find((other) => hearQuestion.test(normalize(other.question || other.label)));
    const sources = heardSources(profile);
    if (!before?.value || !sources.includes(HEARD_DEFAULT)) return undefined;
    return field.options.find((option) => /^other\b|\bother$/i.test(option.trim()) && !/\bevent\b/i.test(option));
  }
  if (!/^(text|textarea)$/.test(field.kind)) return undefined;
  const label = normalize(field.label);
  // A box that says itself it follows the list, for a source the list does
  // not offer: "Where else did you hear about this opportunity, that is not
  // listed above as an option?" (TikTok). Its
  // list may have no name the page gives it.
  if (/\b(where|how) else did you (hear|learn|find out)\b/.test(label) && /\bnot (listed|shown|included)\b/.test(label)) {
    const sources = heardSources(profile);
    return sources.includes(HEARD_DEFAULT) ? HEARD_DEFAULT : sources[0];
  }
  // Or a box asking for more about Other, among the list's other choices
  // ("If "Industry Conference" or "Other," please provide more details",
  // one employer's Ashby).
  if (!/^(please specify|specify|if other|other|if other please specify|please specify other|other please specify|if you selected other)\b/.test(label) && !/\bplease specify\b/.test(label) &&
      !(/^if\b.*\bother\b/.test(label) && /\b(specify|provide (more |further |additional )?details?|explain|tell us more|describe|elaborate)\b/.test(label)) &&
      // "If applicable, please provide info." under an iCIMS source list.
      !/^if applicable,? (please )?(provide|give|enter|specify)( more| further| additional)? (info|information|details?)\b/.test(label) &&
      // "Select additional source details, if applicable" (an iCIMS text box,
      // required, right after its source list).
      !/^(select |enter |provide )?(additional |more )?source details?\b/.test(label)) return undefined;
  const at = fields.indexOf(field);
  const before = fields.slice(Math.max(0, at - 3), at).reverse().find((other) => hearQuestion.test(normalize(other.question || other.label)));
  // Its Other, however the list words it ("Job Board - Other", "Other Job Board").
  const sources = heardSources(profile);
  // A native list's value may be its option's id ("17"): its text says the choice.
  const chosen = (before?.valueText || before?.value || "").trim();
  const board = sources.includes(HEARD_DEFAULT) && jobBoards.some((name) => normalize(name) === normalize(chosen));
  if (!before || !(/\bothers?\b/i.test(chosen) || board)) return undefined;
  return sources.includes(HEARD_DEFAULT) ? HEARD_DEFAULT : sources[0];
}

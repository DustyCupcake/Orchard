import { isSafeHref } from "../content/parse";
import { periodText } from "../retention/periods";
import type { PrivacyNotice } from "./document";

// The privacy notice Orchard suggests (docs/plans/data-privacy-plan.md §4.2):
// plain text in the content syntax, written from facts about the install, with
// `[fill in: …]` where only the community knows. Pure, so the tests can hold it
// to every combination of facts.
//
// Everything here is a promise a community may publish as its own, so it says
// only what Orchard does today. When the code starts doing something new with
// people's data, or starts deleting it, change this in the same pull request:
// every administrator is then told their published notice may be out of date.

export type PrivacyFacts = {
  /** The community's public contact address (Settings → Voice), or null. */
  contactAddress: string | null;
  modules: readonly string[];
  /** Whether any live profile question is marked sensitive. */
  sensitiveQuestions: boolean;
  /** What the community asks consent for, in its own words. */
  consentPurposes: readonly { label: string; notice: string }[];
  /**
   * Who delivers email: a service we know by name, "unknown" for any other mail
   * server (whose address is nobody's business on a public page), or null when
   * none is set up.
   */
  emailProvider: string | null;
  /** The single sign-on server's name, or null. */
  signInHost: string | null;
  /** Admitting someone creates their account on that server. */
  signInAccounts: boolean;
  /** Permissions open to every member, which changes who reads what. */
  open: { support: boolean; conflicts: boolean; recruitment: boolean };
  push: boolean;
  /** Members may connect an AI agent. */
  agents: boolean;
  /** Feedback about the app is emailed to whoever keeps it running. */
  feedback: boolean;
};

export const NO_FACTS: PrivacyFacts = {
  contactAddress: null,
  modules: [],
  sensitiveQuestions: false,
  consentPurposes: [],
  emailProvider: null,
  signInHost: null,
  signInAccounts: false,
  open: { support: false, conflicts: false, recruitment: false },
  push: false,
  agents: false,
  feedback: false,
};

/** Text from elsewhere, kept as words: nothing in it becomes formatting, and it stays on its line. */
export function asPlainText(text: string): string {
  return text.replace(/[\s\u0085]+/g, " ").trim().replace(/[\\{}*_[\]]/g, "\\$&");
}

/** A consent text at a length that leaves room for the rest of the section. */
function shortened(text: string): string {
  const plain = text.trim();
  return plain.length <= 600 ? plain : `${plain.slice(0, 600).trimEnd()}… (the full text is on your profile)`;
}

function contactLink(address: string | null): string | null {
  if (!address) return null;
  const text = asPlainText(address);
  // Some valid addresses (o'brien@…) can't be written as a link.
  return isSafeHref(`mailto:${address}`) && !/[()]/.test(address) ? `[${text}](mailto:${address})` : text;
}

const blocks = (...parts: (string | false | null)[]) => parts.filter((p): p is string => Boolean(p)).join("\n\n");
const list = (...items: (string | false | null)[]) =>
  items
    .filter((i): i is string => Boolean(i))
    .map((i) => `- ${i}`)
    .join("\n");

export function suggestedNotice(facts: PrivacyFacts): PrivacyNotice {
  const on = (module: string) => facts.modules.includes(module);
  const contact = contactLink(facts.contactAddress);

  return {
    who: blocks(
      "{community} decides what is collected here and why, and is responsible for it. In the law's words, we are the controller of your data.",
      "Our legal name and address: [fill in: the registered name and postal address of the organisation behind the community]",
      `For any question about your data, write to ${contact ?? "[fill in: an email address]"}.`,
    ),

    what: blocks(
      "### Taking part",
      "Your name, your email address, any other contact details and languages you add, your answers to the community's questions about you, the tasks, shifts and events you take on, and what you write here. We need this to run the community with you in it. Legal basis: what we agreed with you when you joined.",
      "If another member invites you, they give us your name and email address. Legal basis: our legitimate interest in inviting people we know.",
      `We also note when a request to you goes unanswered, such as being asked to take on a task, so that the people coordinating can check in with you. You can see what is noted on your profile. ${facts.open.support ? "Any member" : "A member who gives support"} can look at the app as you see it, to help you or to fix something. They then see everything you see, including your sensitive answers and all your contact details. Each time is recorded. Legal basis: our legitimate interest in keeping the community running.`,
      facts.sensitiveQuestions &&
        blocks(
          "### Sensitive answers",
          "Some questions about you may touch on sensitive things, such as your health. Answering them is your choice. Beside each one you see who can read your answer, and you can untick any of them before you save, or change it later on your profile. Legal basis: your consent.",
        ),
      facts.consentPurposes.length > 0 &&
        blocks(
          "### What we ask your consent for",
          list(...facts.consentPurposes.map((p) => `**${asPlainText(p.label)}**: ${asPlainText(shortened(p.notice))}`)),
          "You can take each of these back at any time, on your profile under Privacy and consent.",
        ),
      "### In an emergency",
      "When something is wrong, any member can open the contact details you keep for emergencies only, and the sensitive answers whose question says so. The address you sign in with is kept this way unless you share it more widely. It is recorded, and your dashboard shows you who did it. Legal basis: protecting someone's vital interests. If you give us the details of somebody else, such as a relative, please tell them.",
      on("recruitment") &&
        blocks(
          "### Applying to join",
          `Your name, your email address, your application, what you and we write to each other, what members say about knowing you, notes from any conversation we have with you, and what was decided. ${facts.open.recruitment ? "Any member" : "The members who handle applications"} can read this. All members may be asked whether they know you and see your name, and a concern one of them raises may not be shown to you. Legal basis: you asked us to consider you.`,
        ),
      "### Writing to us",
      "Your message and how to reach you, so that somebody can answer. Legal basis: our legitimate interest in replying to you.",
      on("kitchen") &&
        blocks("### Food", "What you tell us about what you eat, and what you can't. All members can see it, except where the question says who can read the answer. Legal basis: your consent."),
      on("budget") &&
        blocks("### Money", "What you spent for the community, what you put in, and what is owed to you. Legal basis: our legitimate interest in keeping proper accounts."),
      "### When there is a conflict",
      `A report about a conflict can name you, and you may not be told about it. ${facts.open.conflicts ? "Any member can read it, except those kept out of it" : "It goes to the members who look after conflicts"}. A member can also object to you holding a task, and that is kept too. Legal basis: our legitimate interest in people being safe here.`,
      on("public_site") &&
        blocks("### Photos on our website", "Whoever adds a photo confirms that the people in it agreed. Tell us if you want one taken down."),
      "### Cookies",
      "We only use the cookies that signing in needs: one that keeps you signed in for up to 30 days, and short-lived ones while you sign in. Your browser also remembers choices such as the dark theme. There is no tracking, no advertising and no visitor statistics.",
    ),

    sharing: blocks(
      "Other members see your name, what you do here, and your answers to the community's questions, except where a question says who can read the answer. You choose which members see each of your contact details.",
      "These companies handle data for us:",
      list(
        "[fill in: the company that hosts the server, and in which country] runs the server everything is kept on.",
        facts.emailProvider &&
          `${facts.emailProvider === "unknown" ? "[fill in: the company that delivers our emails]" : asPlainText(facts.emailProvider)} delivers our emails, and so handles your address and what they say.`,
        facts.signInHost && `The sign-in service at ${asPlainText(facts.signInHost)} handles your name and email address when you sign in with it.${facts.signInAccounts ? " When you are admitted, we create an account for you there." : ""} If you sign in there without having an account here, we keep your name and email address so that we can connect you.`,
        facts.push &&
          "If you turn on notifications, your browser's own service (from Google, Apple or Mozilla, for example) carries them to your device. They are encrypted, so it can't read them.",
      ),
      facts.agents &&
        "Members can connect an AI assistant to their account. What it reads, which can include your name, what you have written and what you signed up for, then goes to the AI service that member chose.",
      facts.feedback && "If you report a problem with the app, your message, your name, your email address, the page you were on and which browser you use are emailed to the person who keeps it running.",
      "Outside the European Economic Area: [fill in: which of these companies keep data outside it and what protects it there, or that none do]",
      "We don't sell your data. We pass it to nobody else unless the law obliges us to.",
    ),

    retention: blocks(
      "We keep your data for as long as you are a member. When you leave, your contact details, the answers on your profile, your application and the forms you filled in with your name are deleted at once. What you wrote and did for the community stays, such as comments, pages, answers in assemblies and on tasks, votes and money, without your name on it unless you choose to keep it there. If a text names you, ask us to change it.",
      "These are deleted automatically:",
      // Every period comes from the table the nightly clean-up reads.
      list(
        `Your application, if you don't become a member: ${periodText("applicant")} after it was declined or you withdrew it, with everything written about it. While nobody has decided, it is kept.`,
        `An invitation that doesn't lead to an account: ${periodText("invitation")} after it stops working.`,
        `A message you send us through the form on this site: ${periodText("inquiry")} after you sent it.`,
        facts.signInHost &&
          `Your details from the sign-in service, if you have no account here: ${periodText("unmatchedSignIn")} after you last tried. If we turned you away, we keep only the number that service knows you by, so that it stays that way.`,
        `Notes that a request to you went unanswered: after ${periodText("engagement")}.`,
        `The record of who opened your emergency details, and of who looked at the app as you: after ${periodText("emergencyAccess")}.`,
        `What a message sent to members says: after ${periodText("messageText")}.`,
        `The record of which emails we sent you: after ${periodText("emailDelivery")}.`,
        facts.agents && `The list of what a connected AI assistant looked up: after ${periodText("agentCalls")}.`,
      ),
      "Reports about a conflict, and objections to somebody holding a task, aren't deleted automatically, because they can matter for people's safety long after. You can ask us to delete one.",
      "Backup copies are kept for [fill in: how long, for example 14 days], so something we delete can stay in them until then.",
    ),

    rights: blocks(
      "You can:",
      list(
        "see and correct your details and your answers, on your profile",
        "download a copy of your data, on your profile under Privacy and consent, or ask us for one if you can't sign in",
        "leave, on your profile under Privacy and consent, which deletes your data, or ask us to delete it if you can't sign in or never had an account",
        "take back any consent you gave, which doesn't change what happened before",
        "object to something we do with your data, or ask us to pause it",
      ),
      `Write to ${contact ?? "the address at the top of this notice"}. We answer within a month.`,
      "If you think we handle your data wrongly, you can complain to [fill in: your data protection authority and its website, for example the CNIL in France].",
    ),
  };
}

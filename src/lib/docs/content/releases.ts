// Curated release notes — member-facing, newest first.
//
// Deliberately not generated from CHANGELOG.md. That file is the build
// record: it names migrations, function names, test counts and the
// reasoning behind individual commits, which is exactly right for
// whoever maintains this and exactly wrong for a member opening the
// app on a phone. The two serve different readers and drift apart on
// purpose — which only works if the ownership is explicit, so the
// pointer at the top of CHANGELOG.md and in docs/roadmap.md's
// maintenance note both name this file. A notable user-facing change
// should add a line here, the same way it adds an entry there.
//
// `source` is the CHANGELOG heading this note came from, and is
// asserted to still exist by tests/orchard-docs.test.ts, so a note
// whose source entry has been renamed or deleted fails the suite
// instead of quietly outliving what it summarises. What it does not
// catch is an entry that was never summarised here at all; whether a
// change is one a member would notice is a judgement, and adding the
// line is part of finishing the change.

export type ReleaseNote = {
  date: string;
  title: string;
  summary: string;
  points: string[];
  // The CHANGELOG `##` heading this was written from.
  source: string;
};

export const RELEASE_NOTES: ReleaseNote[] = [
  {
    date: "2027-01-01",
    title: "Leave the community, and take your data with you",
    summary: "You can leave by yourself, from your profile under Privacy and consent. Before, you had to ask.",
    points: [
      "Your contact details, profile answers, application and forms are deleted. What you wrote and did stays, without your name, unless you choose to keep it there.",
      "Your tasks are free for somebody else, and you come off shifts and events that haven't started. You see which ones before you decide.",
      "Somebody who can't sign in, or never had an account, can ask the community. Whoever holds the Admins task can find and erase what is kept about them.",
      "People who left are no longer listed or counted as members.",
    ],
    source: "Leaving, and erasing somebody's data (data privacy, D)",
  },
  {
    date: "2027-01-01",
    title: "Old data is deleted by itself",
    summary: "Orchard no longer keeps things about people for ever. The privacy notice says how long each is kept.",
    points: [
      "If somebody isn't accepted, or takes back their application, it is deleted after 6 months, with everything written about them. They can then apply again.",
      "Messages sent through the public form go after 12 months, and so does what a message to members said. You still see that it was sent.",
      "Notes that you didn't answer a request go after 12 months. The record of who opened your emergency details goes after 24.",
      "Reports about a conflict are not deleted by themselves.",
    ],
    source: "Old data is deleted by itself (data privacy, C)",
  },
  {
    date: "2026-12-31",
    title: "Download your data",
    summary: "You can now take a copy of your data, and see what is noted when you don't answer a request.",
    points: [
      "Go to Profile → Privacy and consent, and choose Download my data. You get a page to read, and the same data for a program.",
      "It says what isn't in it. If somebody raised a concern about you, the copy can't tell you: it says the same to everybody.",
      "The same page shows the requests you haven't answered. Coordinators could already see how many; now you can see which.",
      "If somebody can't sign in, an admin can make a smaller copy for them. It only has what every member can see, and everyone can see in the settings history that it was made.",
    ],
    source: "Download your data (data privacy, B)",
  },
  {
    date: "2026-12-31",
    title: "What happens to your data",
    summary: "Your community now has a privacy notice: what is kept about you, why, who else handles it, and what you can ask for.",
    points: [
      "Read it from the foot of the joining pages, or from Profile → Privacy and consent. Until an admin publishes your community's own, the page says so and shows Orchard's suggestion.",
      "Anyone can help write it under Settings → Voice → Privacy notice. Orchard starts it off from how your community is set up, and marks the parts only you can fill in.",
      "Admins publish it. They are told if something changes later that the notice should mention.",
    ],
    source: "A privacy notice for each community (data privacy, A)",
  },
  {
    date: "2026-12-31",
    title: "The rota: who's on, day by day",
    summary: "Shifts now have a rota page, where you can see a few days at once with everyone who has signed up.",
    points: [
      "Open it with the Rota button on the Shifts page. Every shift is there, also the full ones and those already over.",
      "A dashed circle is a free place. Tap a shift to sign up for it or withdraw.",
      "Each kind of shift has its own colour. If you look after shifts, you can choose it when you edit a series, and give related ones the same.",
    ],
    source: "The rota: who is on, and where the gaps are (rota, B)",
  },
  {
    date: "2026-12-31",
    title: "A circle for everyone",
    summary: "People now have a small coloured circle next to their name, so it's quicker to see who is on a shift or a task.",
    points: [
      "It starts as two letters of your name on a colour. Choose another colour, or an emoji instead of letters, under Profile → Your details.",
      "You'll see them on shifts, tasks, the member list and profiles.",
    ],
    source: "Members have a circle: letters or an emoji on a colour (avatars, A)",
  },
  {
    date: "2026-12-30",
    title: "Tasks can organise shifts",
    summary: "If your task is to set up shifts, like the cooking shifts, you can now add and run them yourself.",
    points: [
      "Choose \"Add shifts to organise…\" in the menu of a task you hold. The task's page then shows its shifts, which ones still need people, and who has signed up.",
      "You can change the dates and details of those shifts and mark who didn't turn up. If you hand the task on, the next person takes over.",
      "Adding shifts is one form that also asks when, with date and time pickers. You no longer add the job first and its dates later.",
      "The shift manager still opens sign-ups for an event, and confirms shifts added after that.",
      "The Shifts page now starts with every shift, including full ones and any happening right now, so you can see who is on what. Before, full shifts were hidden until you changed the filter.",
      "This replaces \"Make this a recurring shift…\", which only copied a task's details.",
    ],
    source: "A task can organise shifts, and its holder runs them",
  },
  {
    date: "2026-12-30",
    title: "Tidier task pages, and tables and colours that match",
    summary: "The last forms that unfolded inside a page now open on their own screen or in a pop-up.",
    points: [
      "Tasks: asking a question, splitting off a subtask, and adding or changing a milestone each have their own screen. Parking, nominating and raising a concern open a pop-up.",
      "A status has the same colour everywhere: yellow is waiting on someone, green is settled, red is refused or late.",
      "Site plan: cancelling a revert no longer reverts anyway, and a zone that can't be deleted says why.",
    ],
    source: "Finishing the shared look, with checks that keep it (UI consistency, G)",
  },
  {
    date: "2026-12-30",
    title: "Community settings are easier to edit",
    summary: "Questions, forms, joining lanes, branches and tiers each open on their own screen instead of unfolding in a long page.",
    points: [
      "If something is missing, what you filled in stays where it is.",
      "Restricted questions: choose a task from a list instead of pasting its ID.",
      "The suggested starter questions are only added once every restricted one has someone picked to read it.",
      "“Ask during onboarding” and “Requires explicit consent” now save when you turn them on.",
    ],
    source: "Settings editors have their own screens (UI consistency, last part of F)",
  },
  {
    date: "2026-12-30",
    title: "Clearer budget decisions, event phases and calendar invites",
    summary: "Forms that used to unfold inside a page now open on their own screen or in a pop-up.",
    points: [
      "Budget: editing your proposal has its own screen, and approving, declining or correcting something opens a pop-up. Withdrawing asks first.",
      "Event settings: phases and the ways people can join each have their own screen.",
      "Calendar: “Invite people” is a button on each of your entries.",
    ],
    source: "Budget decisions, event phases and calendar invites get their own screens and dialogs (UI consistency, part of F)",
  },
  {
    date: "2026-12-30",
    title: "Easier forms for sessions, shifts and recipes",
    summary: "Proposing a session, adding a shift series and suggesting a recipe each open on their own screen.",
    points: [
      "Programme: if something is missing from your proposal, what you filled in stays where it is. Editing a proposal has its own screen too.",
      "Kitchen: “Ask for a dish” and “Share a preference” are buttons on the Suggestions tab.",
      "Pop-ups in the kitchen and shifts close once you've saved.",
    ],
    source: "Proposing a session, adding shifts and suggesting food have their own screens (UI consistency, part of F)",
  },
  {
    date: "2026-12-30",
    title: "Clearer screens for reports, invites and closing an event",
    summary: "Filing a conflict report and creating an invite link each have their own screen, and steps you can't undo ask first.",
    points: [
      "Conflict reports: “File a report” opens its own screen, where you can also choose who never sees it.",
      "Invites: a new link appears at the top of the page with a button to copy it. Revoking one asks first.",
      "Closing an event asks you to confirm, and tells you if its budget hasn't been settled.",
    ],
    source: "Reports, invites and closing an event get their own screens and dialogs (UI consistency, part of F)",
  },
  {
    date: "2026-12-30",
    title: "Applications and pack import, tidied up",
    summary: "The last two pages that looked different from the rest of the app now match it.",
    points: [
      "Applications: each one is a card, with its outcome shown as a coloured label. Subscribing to alerts is at the top of the page.",
      "Starting an event from a saved pack: the preview follows the dates as you type them. They are only for the preview; set the event's dates in its settings.",
    ],
    source: "Applications and the pack import wear the app's own look (UI consistency, part of G)",
  },
  {
    date: "2026-12-30",
    title: "A screen of its own for starting an event",
    summary: "Starting an event is now one form, and it shows where the phases and task dates land while you choose the dates.",
    points: [
      "\"New event\" is at the top of Manage events. Copy the most recent event or start blank, as before.",
      "When you copy an event, the preview follows the dates you type, as a calendar or a list.",
      "If something needs fixing, what you typed stays in the form. Once the event is created you go straight to its settings.",
      "Event types have their own page, linked from Manage events.",
      "Calendar entries are created and edited on their own screens too, and deleting one asks first.",
    ],
    source: "Creating an event has its own screen, with a live preview (UI consistency, E)",
  },
  {
    date: "2026-12-28",
    title: "Told when something is waiting on you",
    summary: "If you hold a task that proposals or other things come in for, you now hear when something starts waiting.",
    points: [
      "One message when the first thing comes in, not one for each. The next comes only after somebody has looked or answered.",
      "One more if the task is flagged: things were left too long, or its date or check-in passed.",
      "It comes by email. Turn it off, or have it ring your phone, under Profile → Notifications: \"Something is waiting on a task you hold\".",
      "Nobody is written to about things that were already waiting before this update.",
    ],
    source: "Holders are told when something is waiting (task flagging, C)",
  },
  {
    date: "2026-12-28",
    title: "A flag when something is waiting on you",
    summary: "If things that come with a task you hold sit ignored for a week, the task is flagged and says what is waiting.",
    points: [
      "For proposals, kitchen suggestions and layout changes, opening the list is enough. You can take your time deciding.",
      "Requests to join, people joining, budget entries and past shifts wait for an answer.",
      "Only the people on the task see the flag for the first week, unless the task is critical.",
      "Nothing that was already waiting before this update counts against anyone.",
      "Conflict reports never flag a task.",
    ],
    source: "Ignored duties flag the task they come with (task flagging, B)",
  },
  {
    date: "2026-12-28",
    title: "Tasks are flagged for a reason, not for being quiet",
    summary: "A task you hold is no longer flagged just because time has passed. Every flag now says why it's there.",
    points: [
      "A task you hold is flagged when its date has passed: its own deadline, or else the end of its phase or event.",
      "\"Still on it\" is gone. Mark the task done, or set a new date and you won't be asked about the old one again.",
      "Only the people on the task see the flag for the first week, unless the task is critical.",
      "Dates in the next week show under Coming up on your Dashboard.",
      "A task nobody has taken isn't flagged months before its phase starts.",
      "Coordinators can sort tasks by last activity.",
    ],
    source: "Tasks are flagged for a reason, not for their age (task flagging, A)",
  },
  {
    date: "2026-12-28",
    title: "A page to read before an interview",
    summary: "Choose one of the public site's pages for people about to be interviewed, and Orchard links them to it.",
    points: [
      "Pick the page under Settings → Voice → Sender and contact. The link keeps working if the page's address changes.",
      "People joining find it in their interview invitation and on their own page.",
    ],
    source: "Picking the page for before an interview (community voice, I1)",
  },
  {
    date: "2026-12-28",
    title: "Emails that don't get lost",
    summary: "When an email can't be sent, Orchard tries again over the next hours, and says so if it never goes.",
    points: [
      "If an email to you didn't arrive, your dashboard tells you, and you can have it sent again under Profile → Contact.",
      "If one to someone joining didn't arrive, the people looking after joining are told, so they can reach the person another way.",
      "You are told which email it was, never what it said.",
    ],
    source: "Emails that don't go are tried again (community voice, E4)",
  },
  {
    date: "2026-12-28",
    title: "Write your own emails",
    summary: "Your community can reword the emails and notifications Orchard sends, under Settings → Voice → Emails.",
    points: [
      "Any member can change a draft; people get the new wording when somebody holding the Wording permission publishes it.",
      "The preview shows the whole email as it will arrive, and Send me a test sends it to you alone.",
      "The links people need can't be removed by accident, and you can go back to the standard wording at any time.",
      "The login link and the address confirmation keep the standard wording, so people can tell they are genuine.",
    ],
    source: "The community's own wording of its emails (community voice, E3)",
  },
  {
    date: "2026-12-28",
    title: "Emails look like the community",
    summary: "Every email now arrives with the community's logo, colours and buttons, instead of as plain text.",
    points: [
      "Bold, lists and buttons in the messages you write arrive that way.",
      "The preview shows the email exactly as it is sent, with a plain-text version for mail programs that need one.",
      "The colours, logo, font and button shape are set under Settings → Voice → Look, which shows a sample email.",
    ],
    source: "Emails in the community's look (community voice, E2)",
  },
  {
    date: "2026-12-28",
    title: "Declined applicants hear from the community",
    summary:
      "When someone isn't accepted, the people looking after joining are reminded to tell them, and can send the message here, as the community.",
    points: [
      "Someone declined and not yet told shows on your to-do list, and on the Recruitment page.",
      "Tell them starts from the community's own starting point, set under Settings → Recruitment, and you can change it before sending.",
      "Told them in person? Mark them as told and nothing is sent.",
      "Nothing is ever sent automatically.",
    ],
    source: "Telling a declined person, as the community (community voice, C1)",
  },
  {
    date: "2026-12-24",
    title: "Writing a message shows how it will arrive",
    summary:
      "Messages now has one Write a message button, and each message is written on its own screen that shows exactly how it will arrive.",
    points: [
      "Write {name} and each person gets their own copy with their name in it. Announcements are one text for everyone.",
      "Bold, italics, links and buttons work, with a short guide beside the message.",
      "Before sending, you see the email as it will arrive and the notification people get.",
      "Send me a test emails it only to you. Tick Replies come to me to have replies reach you.",
      "Invitations to people the community already knows work the same way.",
    ],
    source: "One composer for every message (community voice, C1)",
  },
  {
    date: "2026-12-23",
    title: "Every email speaks for your community",
    summary:
      "Every email the app sends now greets the person by name, signs off as your community, and ends with a short footer saying who sent it and why they got it.",
    points: [
      "The signature and the \"how to reach a person\" line under Settings → Voice → Sender and contact are now used on every email.",
      "Replies go to your public contact address, or the reply-to you set, when you have one.",
      "A notification email links to where the person can turn that kind of email off, or says why it can't be.",
      "The login email and the joining emails use your community's name and your own word for the interview.",
      "The interview invitation can link to a page you wrote for people about to be interviewed: set it under Sender and contact.",
    ],
    source: "Every email speaks for the community (community voice, E1)",
  },
  {
    date: "2026-12-20",
    title: "Extra pages on your public site",
    summary:
      "The extra pages of your public site now have their own addresses, listed at the foot of the site, under a first part your community chooses.",
    points: [
      "Pages live at /info/… until you choose another first part, under Settings → Voice → Public site.",
      "Changing it keeps old links working: they are sent on to the new address.",
      "The pages show up for search engines along with the rest of the site.",
    ],
    source: "The public site's extra pages get their addresses (public site, slice D)",
  },
  {
    date: "2026-12-20",
    title: "Your own words on the joining pages",
    summary:
      "Your community can write its own introduction, closed-season message and thanks on the pages people see before they join, under Settings → Voice → Joining pages.",
    points: [
      "Any member can draft the wording; someone with the new Wording permission publishes it.",
      "Each piece starts from the standard wording, and you can always go back to it.",
      "Logging in keeps its standard wording, so people can tell it is genuine.",
    ],
    source: "The community's own words on the joining pages (community voice, O2)",
  },
  {
    date: "2026-12-20",
    title: "Applying now looks like your community",
    summary:
      "The pages people see before they join (applying, getting in touch, logging in, invitations) now carry your community's name, logo, colours and contact address.",
    points: [
      "Headings name the community: “Apply to join …”, “Log in to …”.",
      "Your own word for the interview is used on the applicant's pages.",
      "While your public site is live, the logo leads back to it.",
    ],
    source: "The outsider pages wear the community's frame (community voice, O1)",
  },
  {
    date: "2026-12-19",
    title: "Put your public website on the internet",
    summary:
      "Once the public site is published, whoever can publish it can now take it live: the community's address then shows the website to everyone.",
    points: [
      "Going live is its own step under Settings → Voice, and can be undone with Take the site offline.",
      "Members see the same site, with a Dashboard button where visitors see Log in. The installed app still opens on the dashboard.",
      "The site wears the community's colours, font and button shape, and shows its logo and contact address.",
      "Get involved lists the ways to apply that are open right now, and says so when applications are closed.",
    ],
    source: "The public site goes live (public site, slice C)",
  },
  {
    date: "2026-12-19",
    title: "Emails now come from your community",
    summary:
      "Settings → Voice has a new Look and voice section: the community's colours and logos, the name its emails come from, its contact address and its own words for things, drafted and then published.",
    points: [
      "Every email Orchard sends now arrives under the community's name, or a sender name you choose.",
      "The colours and logos moved here from General. Logos are uploaded now, rather than linked.",
      "Change the words Orchard uses, such as what you call an interview, and messages use yours.",
      "Admins can change all this, and so can whoever holds a task with the new Look and voice permission. Nothing changes for others until it is published.",
    ],
    source: "The community's look and voice (community voice, F3)",
  },
  {
    date: "2026-12-19",
    title: "Write the community's public website together",
    summary:
      "A new Public site module lets members draft a website for the community, and whoever holds the Public site permission publish it. It isn't on the internet yet: that comes in a later update.",
    points: [
      "Turn the module on under Settings → Operations, then find the site under Settings → Voice. Any member can edit the draft.",
      "The home page has six sections in a fixed order (introduction, about, photos, questions, get involved and contact), and you can add up to 10 pages of your own.",
      "Preview shows the draft as visitors will see it. Publishing keeps every version, and an earlier one can be restored into the draft.",
      "Uploading a photo asks you to confirm that anyone recognisable in it is happy for it to be public. If someone changes their mind, a holder can remove the photo from every version at once.",
    ],
    source: "The public site's editor (public site, slice B)",
  },
  {
    date: "2026-12-19",
    title: "Invitations can be formatted, and show what's wrong as you type",
    summary:
      "Writing an invitation to existing members now uses Orchard's new way of writing, which the community's emails and public site will share.",
    points: [
      "Placeholders such as {name} and {link} are buttons you can click to insert. Your own name is now {writer}.",
      "You can use bold, italic, links, a button and lists. Open Formatting under the message for the list.",
      "Anything that won't work, such as a placeholder that doesn't exist or a link that isn't safe, is pointed out with its line as you type, and the preview shows the message as people will get it.",
    ],
    source: "one way of writing: the content format and its editor",
  },
  {
    date: "2026-12-18",
    title: "The calendar has layers you can switch on and off",
    summary:
      "The calendar now starts from the event you have selected, and lets you look beyond it: other events, finished ones, a single branch, or just some of the community's dates.",
    points: [
      "Open Layers above the calendar. The community's own dates (assemblies, input rounds, polls, birthdays) are on in every view, and you can switch off any part of them.",
      "Add other events to plan ahead, or open the finished ones to look back. Each event can be narrowed to one of its branches.",
      "What you choose stays in the address, so you can share the view, and it only changes the calendar, never what the rest of the app shows. Entries name their event when more than one is showing.",
    ],
    source: "calendar layers: the calendar chooses what it shows",
  },
  {
    date: "2026-12-18",
    title: "Proposals follow the event you have selected",
    summary:
      "The proposals list no longer fills up with accepted tasks from events that have finished.",
    points: [
      "Proposals show for the event you have selected, along with community-level ones, which show whichever event you pick.",
      "When you propose or accept a task, finished events are no longer offered, and the event you have selected is filled in for you.",
    ],
    source: "proposals follow the view scope",
  },
  {
    date: "2026-12-16",
    title: "A connected agent with write access can now create and change tasks",
    summary:
      "If you have connected an AI assistant and allowed it to write in Tasks, it can now create and change tasks for you, not only propose them and comment. This is a widening, so please read it.",
    points: [
      "It can do this wherever you could yourself: if your community lets everyone shape tasks, that is everywhere, and where it does not, it is the branches and events you curate. It cannot claim, release, finish or delete a task, or attach permissions to one.",
      "Existing connections with write access get this too. Nothing was paused and nothing needs confirming, and nobody is sent a separate message about it, so this note is the notice. To take it back, revoke the connection on your profile, or make a new read-only one.",
      "What an assistant creates says Created by an agent on the task. When it changes where a task sits, what it requires or what it depends on, the task's Changes list and the message its holders get say the change went through an agent.",
      "It can also plan a whole set of tasks in one go, with their dependencies, requirements and milestones. It shows you what it would create first, then creates everything or nothing, up to 100 tasks a call.",
      "Your profile now reads out what you curate beside the write box, so you can see what you are handing over. Admins can see in Settings, Connected agents what Read and write covers for Tasks.",
    ],
    source: "connected agents, slice S4a: groundwork for task authoring",
  },
  {
    date: "2026-12-13",
    title: "Tighter rules for concerns, pauses and admin changes",
    summary:
      "A final review of the new permissions closed some loopholes. A few things now work differently, and you may notice them.",
    points: [
      "Stepping back from a task no longer skips confirming that you are still doing it, and people can still raise concerns about the work of someone who has stepped back.",
      "When a round of concerns about the work ends, nobody new is added unless a seat was freed by someone who was not endorsed again. The people who coordinate or curate where the task sits are now told when a round opens.",
      "Someone whose permissions are paused can no longer approve requests to join the task, nominate people or waive requirements for it. A pause now stays in place if they release the task and take it again, and it lifts by itself after 30 days (your community can change that in Settings, Coordination); an admin can lift it at any time.",
      "If the conflict team or the mediation body is open to everyone, a concern about conduct now goes to the admins instead, so not every member can pause someone or see who raised it.",
      "Moving an Admins task to another event, or changing the start date of an event that has one, now needs an admin. Once a newer event's admins have taken over, the old ones cannot come back by changing dates.",
    ],
    source: "permissions overhaul: final security review fixes",
  },
  {
    date: "2026-12-13",
    title: "Missing a confirmation now takes back everything the task gave you",
    summary:
      "When someone doesn't confirm that they are still doing a task, they keep the task but now lose every permission it carries, in every part of the app, all at once.",
    points: [
      "A task can give its holder permissions, such as running the kitchen, managing shifts or handling recruitment. Until now some of these could linger after a missed confirmation. Now none do.",
      "The same applies while someone's permissions are paused during a conduct concern, and when a round of concerns about the work did not endorse them. Pausing and resuming give them back.",
      "Marking yourself as outgoing is different: you keep what the task grants until you actually leave it, so a handover never leaves a gap.",
    ],
    source: "permissions overhaul: one authority rule for lapsed, displaced and paused holders",
  },
  {
    date: "2026-12-13",
    title: "You can raise a concern about someone holding a task",
    summary:
      "Anyone can now say, with a short reason and at any time, that they have a concern about someone who holds a task. What happens next depends on whether it is about the work or about conduct or safety.",
    points: [
      "On a task, next to each holder, choose Raise a concern about this holder. You say whether it is about the work (not doing it, not a good fit) or about conduct or safety, and give a reason.",
      "If enough people raise concerns about the work (two, to begin with; your community can change it in Settings, Coordination), the community is asked whether it still backs that person. They stand for endorsement, anyone else can put themselves forward, and they keep the task and what it grants until the round closes. If they are endorsed again they carry on; if not, they become outgoing and the people who were endorsed take the seat.",
      "A concern about conduct or safety never becomes a vote. It goes to the conflict team, who can pause what the task grants that person (they keep the task) while it is looked into. If nobody else is on the conflict team it goes to the mediation body, then to admins.",
      "Who raised a concern is seen by whoever settles it, and by you. The person it is about is told that a round opened or that their grants are paused, never by whom.",
    ],
    source: "permissions overhaul: objections to a task holder",
  },
  {
    date: "2026-12-13",
    title: "A new event's admins replace the old event's",
    summary:
      "Until now, the admins from an earlier event kept their admin rights until somebody removed them. Now they step aside on their own once the next event's admins are in place.",
    points: [
      "When someone takes an Admins task in a newer event, the Admins tasks of older events stop giving admin rights. Until then the old admins keep working, so there is never a moment when nobody can reach Settings, even if the old event has already closed.",
      "An event with no Admins task changes nothing: a reunion weekend leaves the current admins in place, and the next event that appoints admins replaces them.",
      "Admins tasks that aren't in any event are never replaced this way. If you want those to be renewed, ask their holders to confirm (see the note on confirming below).",
      "Only one open event can have Admins set up at a time. You can't give a task the Admin permission, or move one into an event, while a different open event already has one; close that event first.",
    ],
    source: "permissions overhaul: admin succession by event",
  },
  {
    date: "2026-12-13",
    title: "Holders can be asked to confirm they are still doing a task",
    summary:
      "A task can now ask its holders to say, every so often, that they are still doing it. It is a single click, and your community decides which tasks ask and how often.",
    points: [
      "Whoever curates a task turns this on in its edit page and can pick how many months apart (the community's default, 12 months to begin with, is in Settings, Coordination). Turning it on starts everyone's clock from that day.",
      "If you hold a task that asks, you get a reminder a month before it is due and another on the day, and a Still doing this button appears on the task. Each task is confirmed separately, even when you hold several.",
      "If you miss it you stay on the task, but you stop having any permission it gives, and the task opens up so others can take it on. Confirming later puts you back, as long as nobody has taken your place in the meantime.",
      "Coordinators and curators see \"awaiting confirmation\" on the task and on the Coordination page.",
    ],
    source: "permissions overhaul: confirmation of continuing holders",
  },
  {
    date: "2026-12-13",
    title: "You are told when someone changes a task you hold",
    summary:
      "When a curator or an Admin adds or removes a permission on your task, or changes its branch, placement, openness, requirements or dependencies, you get one notification saying who did it, so you can say if it doesn't look right.",
    points: [
      "It is one message per change, not one per field, and you are never told about your own change. Shadows are not told.",
      "It is a notification choice like the others: Settings, Notifications, \"Someone changes a task you hold\". It is a push, on by default.",
      "The task page has a Changes section that lists the latest changes, who made them and when. Everything is also on Settings, History.",
    ],
    source: "permissions overhaul: notifications and the change log",
  },
  {
    date: "2026-12-13",
    title: "A new community is set up step by step",
    summary:
      "When someone starts a new community, a short guided setup walks them through the basics, how the community is organised, what is switched on, and who holds the basic responsibilities.",
    points: [
      "The first person to join is treated as admin and task curator until someone holds those tasks. Nobody else is: a second person arriving on day one is an ordinary member.",
      "In a new community only people who hold the right task can create or restructure tasks, from the start. Existing communities are not changed.",
      "The setup suggests the tasks that carry the basic permissions (Admins, coordination for the community and for each branch, an owner for each module you switch on), lets you trim them, and lets you claim Admins and coordination or leave them open for candidates.",
      "Any Admin can reopen it from Settings, under Review community setup. It only shows what is still missing.",
    ],
    source: "permissions overhaul: founding setup walkthrough",
  },
  {
    date: "2026-12-13",
    title: "Any permission can be given to several tasks",
    summary:
      "A permission no longer belongs to just one task. Giving Budget, Backstop, Recruitment or any other permission to a second task adds it beside the first instead of moving it.",
    points: [
      "Everyone who holds any of those tasks holds the permission, on equal terms. Several people can hold Budget at once, and each can approve, confirm or settle; if two act on the same thing at the same moment, the first one counts and the other is told it was already decided.",
      "Every holder of a Backstop task is that event's backstop: all of them are emailed when a critical task goes unclaimed, and the task page and board name all of them.",
      "Several people can manage the same shift roster, and a second manager is no longer turned away.",
      "Moving a task that carries a permission into an event where another task already grants it now simply works.",
    ],
    source: "permissions overhaul: every module allows several tasks",
  },
  {
    date: "2026-12-13",
    title: "Permissions are picked by typing, and Settings shows who holds what",
    summary:
      "On a task, the permission checkboxes are now one Permissions field: type to find a permission, press Enter to add it. It only offers what you are allowed to hand out on that task.",
    points: [
      "A permission the task already has but you cannot change shows as a locked chip, with the reason.",
      "Proposals: anyone who can hand out at least one permission now sees the same field when activating a proposal, not only Admins.",
      "Settings, Access & permissions lists for each permission which tasks grant it, where, and who holds them, with a link to each task. Admins still attach the sensitive ones there; the rest are attached on the task itself.",
    ],
    source: "permissions overhaul: autocomplete and the settings overview",
  },
  {
    date: "2026-12-13",
    title: "Curators can hand out permissions in their own area",
    summary:
      "Attaching a permission to a task is no longer only for Admins. People who curate a branch or an event can give out the permissions an Admin has allowed for that branch, on tasks in their own area.",
    points: [
      "Admin, Support, Backstop, Budget, Conflict team and Announcements stay with Admins only. Budget can now be attached from a task by an Admin, like any other permission, instead of only from Settings.",
      "In Settings, Access & permissions, a new Branch links section lets an Admin say which permissions each branch's curators may hand out, for example Kitchen for the Fruit branch.",
      "A branch's curators can also hand out Branch coordination and Task curation in their own branch. Community-wide ones, and everything else, are for community curators and Admins.",
      "On a task's edit page, a permission you cannot change is shown greyed out with the reason, and is left as it was when you save.",
      "Nothing changes while task curation is open to everyone: only people who hold a curation task, and Admins, can attach permissions.",
    ],
    source: "permissions overhaul: grant tiers and branch links",
  },
  {
    date: "2026-12-13",
    title: "Tighter rules on who can edit, split and decline",
    summary:
      "A review of the new task permissions closed several gaps. Day to day, a few things are now limited to the people they concern.",
    points: [
      "Editing a task's title, description, effort, capacity or tags is for the people holding it and for curators. Everyone can still edit while task curation is open to everyone.",
      "Declining a proposal is for the person who made it (to withdraw it) and for curators.",
      "A subtask belongs to its parent's branch and event. If you are not a curator, it starts as an ordinary open task, not a critical one.",
      "Scheduling a call, which adds two tasks to a branch, needs the same permission as adding a task there.",
      "Importing a task pack that carries permissions needs Admins, and Admin, Budget, View-as and similar permissions are never copied by a pack or when an event is cloned.",
    ],
    source: "permissions overhaul: security review fixes",
  },
  {
    date: "2026-12-13",
    title: "Who shapes tasks is now a permission",
    summary:
      "Creating tasks, changing a task's branch, event or criticality, editing requirements and dependencies, and deleting tasks can now be limited to the people who curate that part of the community. Nothing changes until your community turns it off for everyone.",
    points: [
      "Two new permissions in Settings: Task curation (a branch) and Community task curation (everything). Coordination tasks carry them by default.",
      "Right now they are open to everyone, so everything works as before. Closing them in Settings leaves shaping to the people holding a task that grants them, and to Admins.",
      "Anyone can still propose a task. Holders can still edit their task's description, effort, capacity and tags.",
      "If you cannot change a task's placement, the edit page shows it read-only instead of failing when you save.",
    ],
    source: "task curation: shaping tasks is a grant, and it ships open",
  },
  {
    date: "2026-12-13",
    title: "Admins no longer have to be chosen by endorsement",
    summary:
      "Whether Admins is chosen by endorsement is now the community's choice, task by task. This also fixes a case where everyone could change settings after Admins was claimed the ordinary way.",
    points: [
      "A task that gives Admins can use any way of being claimed, not only community endorsement, and you can change it later.",
      "Fixed: if the Admins task was claimed without an endorsement, every member could still change community settings. Now only the people holding Admins can.",
      "The same applies when Admins is added to a task that someone already holds.",
    ],
    source: "admins no longer have to be chosen by endorsement, and any first holder ends the open bootstrap",
  },
  {
    date: "2026-12-13",
    title: "Clearer forms, and application answers that reach the profile",
    summary:
      "A form now starts by saying who fills it in, and a question linked to the profile is asked exactly the way the profile asks it, so the answer is kept when an applicant becomes a member.",
    points: [
      "Choose Members or The public first. Public forms are for people who aren't members yet, like the application.",
      "On a members form you can let people leave their name off. A public form has no names to hide, so it doesn't offer that.",
      "Link a question to Name, Email, Languages or a profile question by searching for it. A linked question takes the profile question's answer type and choices.",
      "Any question can have a line of help text under it.",
      "Short answer and Long answer are now answer types of their own.",
    ],
    source: "forms say who fills them in, and linked questions are asked the way the profile asks them",
  },
  {
    date: "2026-12-12",
    title: "Split an event's costs among the people at it",
    summary:
      "An event's budget can now be shared instead of pooled: no one is asked for a contribution, everything spent is split among the people coming, and everyone settles up with whoever paid.",
    points: [
      "The budget holder chooses pooled or shared on the budget page, before anything is entered.",
      "Everyone marked coming shares the costs. The holder can add or remove people.",
      "Say \"I didn't have this\" on a line or an expense and you're left out of its split.",
      "The page shows what you owe or are owed, and the fewest payments that square everyone. A payment counts once whoever was paid says it arrived.",
      "Everyone sharing can see every expense and every balance.",
      "If someone is still owed after the event's books are closed, the community fund's holder can pay them. Whoever hasn't paid then owes the community fund.",
    ],
    source: "an event's costs can be shared among the people at it",
  },
  {
    date: "2026-12-12",
    title: "Borrow for a big project, and ask the community fund for what you need",
    summary:
      "A big project can now be part paid for with a loan, so its cost is spread over two years. Proposals no longer need a number of backers before they can be approved.",
    points: [
      "Say \"I'd like this\" on a project you want. The budget holder sees how many people want it, and decides.",
      "The holder can fund part of a project with a loan. Only the rest counts towards what everyone is asked for.",
      "The holder records who lent the money and pays them back from a later budget. The next event's budget starts with a \"Loan payoff\" line for what is still owed.",
      "Everyone can see how much the community owes. Only the budget holders and the lender can see who lent it.",
      "An event's holder can ask the community fund for any amount, with a reason. The fund's holder approves or declines it.",
    ],
    source: "projects can be part funded by a loan, and the community fund is simply asked",
  },
  {
    date: "2026-12-12",
    title: "Paste a spreadsheet into the budget, and download it again",
    summary:
      "Kept your expenses in a spreadsheet? Paste them into an event's budget, check what each row becomes, and only then import. You can also download the budget as a spreadsheet.",
    points: [
      "The import page shows every row before anything is saved: the date, the amount, who paid and which line it goes against. Change the line where the guess is wrong.",
      "Rows it can't read, or that look like something already entered, are left out and say why. Pasting the same sheet twice adds nothing the second time.",
      "Your rows go in the way they would if you typed them, so they wait for the budget holder unless they're for a section you manage.",
      "From the Money tab, download the lines, the ledger and who is owed. You get the same rows the page shows you.",
      "If you manage a section, you now see everything spent in it.",
    ],
    source: "budgets take a spreadsheet in, and give one back",
  },
  {
    date: "2026-12-12",
    title: "Expenses go against a line, and you can see what you're owed",
    summary:
      "When you add an expense, say which line of the budget it's for, and the budget keeps track of who paid for what and who still needs paying back.",
    points: [
      "If you manage a section through your task, your expenses in it count straight away. Everyone else's wait for the budget holder, and you can change yours until they decide.",
      "Tick \"this line is done\" when nothing more will be spent on it, and it counts at exactly what was spent.",
      "Say whether you have the receipt. Uploading it comes later.",
      "Paid for something yourself? It's on your new My money page until you're paid back, in full or in part. Or ask for it to count as your contribution instead.",
      "The budget holder sees what's waiting on them at the top of the budget, and a section's manager sees anything in their sections that needs an estimate or has gone over.",
    ],
    source: "expenses go against lines, and the budget knows who it owes",
  },
  {
    date: "2026-12-12",
    title: "Budgets in sections, and the ask in three figures",
    summary:
      "An event's budget is now a set of sections, like the kitchen or the build, each with its own lines, and the page works out what everyone would need to give on average to cover it.",
    points: [
      "A line can be a plain amount, or so much per person or per person per day, so the food line follows how many people have said they're coming.",
      "Tie a section to a task, and whoever holds that task keeps its lines up to date. Mark a line done once its real cost is known and it counts at exactly that.",
      "The overview shows three averages: what covers the base costs, what covers the approved proposals too, and what covers everything proposed.",
      "The budget holder publishes the ask, and sees when the plan has moved since. Nothing is locked: the numbers keep updating.",
      "When you add an expense, say which line it's for.",
      "Pledges are no longer asked for. A new event starts with a section for each branch, and a cloned event copies the sections and lines of the one it came from.",
    ],
    source: "an event's budget is sections of lines, and the ask comes in tiers",
  },
  {
    date: "2026-12-12",
    title: "Hear when a new event opens",
    summary: "When a new event opens, you get an email with a link straight to saying whether you're coming.",
    points: [
      "The link opens the getting-started step for that event, so you can answer and pick something to do in one go.",
      "It comes by email unless you turn it off. To have your phone ring for it too, turn on “A new event opens” under Notifications on your profile.",
    ],
    source: "everyone hears when a new event opens",
  },
  {
    date: "2026-12-12",
    title: "A guided walkthrough for getting started",
    summary:
      "The first time you log in, and the first time after a new event opens, you're taken through what's left to do one step at a time.",
    points: [
      "Each step is one short page: your name and contact details, a few questions, whether you're coming, and something to do.",
      "Every step has “Do this later”, and the dashboard is always one click away. When you come back, you pick up where you left off.",
      "You can pick a task right there from a few suggestions for the event, or sign up for a shift instead.",
      "If you've been around a while, there's a step about welcoming new people: turning on recruitment alerts, and how many newcomers you could accompany at this event (none is a fine answer).",
      "When someone new joins, people who said they could accompany them, and still have room, are suggested for it. Nobody is assigned.",
      "You can change how many newcomers you could accompany at any time on the Recruitment page.",
      "The sidebar box now opens the walkthrough at your next step.",
    ],
    source: "a guided walkthrough for getting started, and a step for welcoming new people",
  },
  {
    date: "2026-12-12",
    title: "A checklist for getting started",
    summary:
      "Your dashboard now lists what's left to do: for you, and for each event that's open. It stays until everything on it is done.",
    points: [
      "It covers telling us your name, answering the questions your community asks everyone, saying whether you're coming, and picking a task or a shift.",
      "A small box in the sidebar (at the top of the screen on a phone) shows how far along you are and links to the list.",
      "When a new event opens, its steps appear on the list by themselves.",
      "If you're not coming to an event, you won't be asked to pick a task for it.",
      "Nothing is locked while the list is open: it's a reminder, not a gate.",
      "Press Tab on any page to reach a new “Skip to content” link.",
    ],
    source: "a getting-started checklist that stays until it's done",
  },
  {
    date: "2026-12-12",
    title: "Budget amounts can have cents",
    summary:
      "Every amount in the budget, from an expense to the ask, can now be entered with cents, so a receipt goes in exactly as it reads.",
    points: [
      "Type it the way you write it: 74.95 and 74,95 both work, and so do 1.500 or 1,500 for fifteen hundred.",
      "Amounts show cents only when they have some, so a plan of round numbers still reads as round numbers.",
      "What each person is asked for is still rounded up to a whole amount.",
      "Everything already in your budget kept its value.",
    ],
    source: "budget amounts can have cents",
  },
  {
    date: "2026-12-12",
    title: "Closing an event clears it off your dashboard",
    summary:
      "Once an event is closed, nothing from it shows up as something to do any more: not on your dashboard, not in the counts in the sidebar, and no reminders about it.",
    points: [
      "Its tasks, check-ins, requests, nominations, shifts and the rest are all still there, exactly as they were when it closed. To look back at them, pick the closed event in the event switcher, or search for it under Find a closed event.",
      "The one thing still asked after an event closes is settling its budget: confirming what was spent and closing its books.",
      "A new event's budget now starts with no fixed costs. Only an event you clone from an earlier one copies that event's fixed costs as a starting point.",
    ],
    source: "a closed event leaves the dashboard, and a new event's budget starts clean",
  },
  {
    date: "2026-12-11",
    title: "Choose what gets sent to your phone, and what comes by email",
    summary:
      "There is now a Notifications page on your profile where you decide, for each kind of thing, whether it rings your phone or computer, arrives by email, both, or neither.",
    points: [
      "On an iPhone, add Orchard to your Home Screen first (Share, then Add to Home Screen) and open it from there; then turn notifications on from Profile, Notifications. Android and desktop browsers work without installing anything.",
      "Out of the box only things that need you ring your phone: someone asking you to take a task (and a reminder halfway through if you haven't answered), someone asking to join a task you can approve, someone asking you to vouch for a person joining, a new application (if you're subscribed to recruitment alerts or hold a recruitment task), and a shift you signed up for, about an hour before it starts. Everything else is opt-in (including a round of questions opening, and a nudge before it closes if you haven't answered), and four buttons at the top (just the essentials, plus messages, everything, nothing) set it in one tap.",
      "\"Hide details on my lock screen\" makes every notification say only that something needs your attention, so nobody glancing at your phone can read what it is about.",
      "The email box that was on your profile now lives on this page, as \"Email me the things I've ticked above\". A task someone asks you to take is still always emailed, because it has a few days to answer and the email has the answer buttons.",
      "Your Dashboard still shows everything. A notification only nudges you toward it.",
    ],
    source: "notifications can be chosen per kind, by email or on your phone",
  },
  {
    date: "2026-12-11",
    title: "Tell us about a problem or an idea without leaving the app",
    summary:
      "The bug icon in the sidebar now opens a short form instead of sending you to GitHub, so you don't need an account anywhere to be heard.",
    points: [
      "Click the bug icon next to your name at the bottom of the sidebar, choose whether it's something not working, an idea or something else, and write a few lines.",
      "It goes by email to the person who looks after this site. Your name, your email address and the page you were on are included, so you don't have to explain where you were.",
      "If it needs an answer, the reply comes to your email.",
    ],
    source: "the bug button opens a form instead of GitHub",
  },
  {
    date: "2026-11-27",
    title: "Everyone can see the shopping list, and who is on each shift",
    summary:
      "The Kitchen's shopping list is no longer just for the person who runs the kitchen, and the Shifts page now names who has signed up.",
    points: [
      "Open the menu at the top of the Kitchen page and choose Shopping list to see what to buy for each meal, worked out from the recipes and how many are eating.",
      "Only the kitchen's holder can still change meals, dishes and ingredients.",
      "On the Shifts page, every shift lists the people who have signed up next to how many places are filled, so you can see who you will be working with and which shifts still need someone.",
    ],
    source: "the shopping list is everyone's, and shifts show who has signed up",
  },
  {
    date: "2026-11-24",
    title: "The budget page is easier to get around",
    summary:
      "An event's budget now has Overview, Proposals and Money tabs, and the person who looks after the budget edits it on its own page.",
    points: [
      "Overview says where things stand at a glance — whether it is open, how many proposals are waiting, and how much has been paid in — with links to the details.",
      "Proposals and the money (what has been paid in, spent and set aside) each have their own tab, and after you do something the page opens on the tab it affects.",
      "The budget's holder now has an \"Edit budget\" button. Its page holds the title, fixed costs, proposal deadline and the ask per person, and keeps what you typed if something is refused.",
      "Fixed costs and proposal lines show what each multiplied line comes to, and a running total, as you type.",
      "When the Kitchen is on, the budget's holder can turn the shopping list into a proposal. The lines are filled in with each item's name at an amount of 1, because the Kitchen doesn't know prices, so replace those with what you expect to pay.",
    ],
    source: "the budget page has tabs, its own edit screen, and a bridge from the kitchen shopping list",
  },
  {
    date: "2026-11-24",
    title: "Permissions on a task are easier to scan",
    summary:
      "The permissions a task grants now use the same groups as the settings page, with Budget shown as a settings-only item instead of being missing.",
    points: [
      "Admins editing a task now see permissions in two groups — community-wide and per-event — matching Access & permissions in community settings.",
      "Budget appears in the list but stays locked: it is still set only in community settings, with a link there and a note if it is already set on this task.",
      "The long checkbox list is hidden behind \"Edit permissions\" until you open it; a \"Grants:\" line above it says what the task grants now. The same list is used when activating a proposal.",
    ],
    source: "permissions on a task read like the settings page",
  },
  {
    date: "2026-11-24",
    title: "Search the community settings",
    summary:
      "The community settings page has a search box above its tabs. Type what you're looking for and it takes you to the right tab and opens the setting.",
    points: [
      "Type a word or two — \"colours\", \"sso\", \"doors\", \"diet\", \"budget owner\" — and the matching settings are listed with the tab each is on and a line about what it does.",
      "Choosing a result goes to that tab, scrolls to the section and opens it if it is a collapsed card. Press Enter to take the first result, Escape to clear the box.",
      "It covers every section across the tabs, each access-and-permissions role, and the History tab; the Kitchen questions are included while the Kitchen is on.",
    ],
    source: "the community settings page has a search box",
  },
  {
    date: "2026-11-23",
    title: "Sign-in takes you back to the page you were trying to open",
    summary:
      "When a click bounces you to the login page, signing in now returns you to that page — with Zitadel or a magic link — instead of the dashboard.",
    points: [
      "Click a link while signed out and the app bounces you to the login page, as before — but it now remembers the page you were trying to open.",
      "Signing in through your community's account system (Zitadel), or with a login link, now returns you to that page instead of the dashboard.",
      "The destination is an app page, validated before it is used, so a crafted link can't send you somewhere unexpected.",
      "Logins that start from the front door, with no page you were trying to open, still land you on the dashboard or your first screen as before.",
    ],
    source: "a sign-in remembers the page you were trying to open",
  },
  {
    date: "2026-11-23",
    title: "Shifts: a tab per event, a calendar, and standing shifts on their own",
    summary: "The Shifts page now shows one event at a time, as a list or a calendar you can sign up from, and keeps repeating shifts in their own tab.",
    points: [
      "Each event with shifts has its own tab, plus a Standing tab for shifts that repeat all year. With only one, there are no tabs.",
      "An event's tab says whether sign-ups are open and who manages them, then shows its shifts as a list by day or as a calendar. Tap a shift on the calendar to sign up or withdraw.",
      "Shifts at the same time sit side by side. The calendar shows one day on a phone, two on a tablet and three on a computer.",
      "Filter by tag, branch, day or time of day. Whoever sets up a series can now give it tags, such as cooking or tidying.",
      "Standing shifts are one card per job, such as \"Weekly on Tue · 18:00–20:00\", with the next shift ready to sign up for.",
    ],
    source: "shifts: an event-by-event schedule with a calendar, and standing shifts as their own tab",
  },
  {
    date: "2026-11-23",
    title: "Move a dish into the recipe box, and pull the box's changes back",
    summary: "If you hold the kitchen, a dish you built on a menu can now go straight into the recipe box, and a dish copied from the box can catch up when the recipe is improved.",
    points: [
      "Open a dish on a draft menu and choose \"Save to the recipe box\". The recipe is added already accepted, in your name, with its ingredients, so you can put it on other menus straight away.",
      "When someone edits a recipe in the box, dishes copied from it show \"box version changed\" on the draft menu. \"Update from the recipe box\" brings the new name, notes, ingredients and servings into the dish, and keeps the number of portions you chose.",
      "Updating replaces any ingredient changes you made on the dish, so it asks first. Published menus stay locked, and accepting or declining a recipe doesn't count as a change.",
    ],
    source: "a kitchen holder can save a dish to the recipe box, and pull the box's changes back into a dish",
  },
  {
    date: "2026-11-22",
    title: "Your plans lead the event page; events, settings and clone live elsewhere",
    summary:
      "The event page is now shaped around your participation — your plans are first — and everything else moved to other places: the manage events page (the events, event types and create form), the event settings page (capacity, dates, doors, lanes, phases, the waitlist), and a status circle on each event in the switcher.",
    points: [
      "The event page (/{id}/participation) shows the event's name and a brief overview — capacity, coming, remaining seats, the returning window — at the top, then \"Your plans\" — the form where you say you're coming, your dates and your note — as the first thing you see. The shift roster, event settings, lanes, phases, waitlist and export moved off this page.",
      "The nav switcher's \"Manage events\" now opens /manage-events: the community's events, open ones first, each with an Edit button to its settings page; the event types; and the form to start a new event — blank or cloned from the most recent.",
      "Each event's settings live at /{id}/settings — capacity, dates, time zone, doors, application form, joining windows, plus its lanes, phase dates and the waitlist, at the top: the people approved but the event is full. The gear icon next to each event in the switcher now opens this page. Closed events have no settings page, and closing one returns you to the manage events page.",
      "A status circle sits next to each event in the switcher: green for coming, yellow for maybe, dark for not coming, and an empty outline when you haven't said. Clicking it goes to your participation page.",
      "The community settings page is now 7 tabs instead of 10: Branches moved into General, Tiers into Access & permissions, Coordination and Modules are now one \"Operations\" tab, and the Events & Tiers tab is gone — its event types are on the manage events page.",
    ],
    source: "the event page is for your plans; events, settings and clone live elsewhere",
  },
  {
    date: "2026-11-22",
    title: "Archived questions have one home; the Events tab lists the events",
    summary:
      "The Profile & Privacy tab's Public and Restricted groups no longer mix archived questions into the questions still being asked — they now sit together under one collapsed group at the end of the section. The Events & Tiers tab starts with a list of the community's events.",
    points: [
      "The Public and Restricted groups on Profile & Privacy show only the questions that are still being asked — standing and per-event ones, plus the dormant per-event ones under their own \"more for other events\" group. Archived questions appear together under \"Archived questions (N)\", collapsed by default, where you can unarchive any of them or open its card for its facts and past answers.",
      "The Events & Tiers tab now starts with an \"Events\" section: one line per event, its date range and capacity, and whether it is closed — each linking to the event's own settings (then /{id}/participation, now /{id}/settings). Event dates, capacity and joining rules still live on that settings page.",
    ],
    source: "archived profile questions live in one place; the Events & Tiers tab lists the community's events",
  },
  {
    date: "2026-11-22",
    title: "Your community can have its own app icon",
    summary: "Admins can upload one PNG in Settings, and Orchard makes the browser-tab and phone home-screen icons from it.",
    points: [
      "Under Settings → General → Look there's now an App icon card. Upload a square PNG — 512×512 or larger looks best — and the tab, the phone home screen and the install icon all change with it.",
      "The other sizes are made for you, including a padded version Android can crop to its launcher's shape. There's no need to make a set of files by hand.",
      "Until a community uploads one, the Orchard mark is used. Remove switches back to it.",
    ],
    source: "a community can set its own app icon, and the phone icons come with it",
  },
  {
    date: "2026-11-22",
    title: "Kitchen forms stop throwing away your work",
    summary: "Two small fixes from people actually using the Kitchen: a recipe that fails to save now keeps everything you typed, and adding an ingredient no longer closes the dish you were editing.",
    points: [
      "If a recipe amount isn't a number, the form shows the error and keeps the title, method, flags and every ingredient row exactly as you wrote them. Fix the amount and submit again — no retyping.",
      "Adding, changing or removing an ingredient — or saving a multiplier — now leaves the dish editor open. The new row appears in the list and the add box clears, ready for the next one.",
    ],
    source: "kitchen forms keep what you typed, and adding an ingredient no longer closes the dish",
  },
  {
    date: "2026-11-22",
    title: "A community recipe box, and menus you can see while they're draft",
    summary: "Recipes now have a home beyond one meal: everyone can browse, suggest, Yum and discuss them, and a draft menu is open for early concerns instead of appearing only once it's locked.",
    points: [
      "Kitchen's ⋯ menu now has \"Recipe box\". \"Suggest a recipe\" is still the main button; there's no extra item in the navigation.",
      "Anyone can suggest a recipe, add an attributed comment, and give a Yum. A Yum is just a count of support — it isn't a vote, nothing is ranked, and no list says who Yummed what. Your own recipe counts as a Yum already.",
      "Whoever currently holds Kitchen can accept a recipe, or decline it with a reason such as a duplicate or something that can't be cooked from. Declined recipes stay visible so their author can fix and resubmit them.",
      "Only accepted recipes can go into a meal. Choose \"Add to meal plan…\" on a recipe, or type its name into a meal on the Menu tab. The recipe is copied into that meal, so changing the box later doesn't change what you planned.",
      "The suggested amount comes from how many people still need feeding, rounded to a half portion; you can change it, and the menu and shopping list both use the number you chose.",
      "Draft menus are visible to everyone now. You can add a concern to any meal while the menu is being worked on; publishing locks the edits and closes those comments.",
      "If your community has the \"How do you eat?\" question, the Kitchen now shows a tally of veggie, vegan and omni answers. It's a count for planning, not a safety check, and it never names anyone.",
    ],
    source: "a community recipe box, draft menus members can read, and a public diet tally",
  },
  {
    date: "2026-11-22",
    title: "Days read as weekdays inside a short event",
    summary: "If you read dates as periods, a day inside an event or phase that lasts a week or less now reads as its weekday — on shifts, the kitchen, the programme and more, not just tasks.",
    points: [
      "Shifts, the calendar, the kitchen's menu and shopping days, the programme, the dashboard and the board's check-in dates all follow your \"Date display\" setting now. Before, only some of them did, and shifts never did.",
      "A shift or programme slot inside a short event reads \"Fri, 14:00–15:30\"; where the page isn't already about that event it reads \"Peach Please · Fri\", and \"Peach Please · Set-up · Tue\" if it falls in a phase.",
      "Kitchen days and programme columns show just the weekday. Anything outside a short event or phase, or with no event at all, keeps its full date, and so does everything if you choose Exact.",
      "A task that belongs to a phase reads its dates against that phase, even if another phase overlaps it.",
      "The community setting's wording now says what Period does. Nothing about the dates themselves has changed, only how they read.",
    ],
    source: "shifts read as a weekday inside a short event, following the date display setting",
  },
  {
    date: "2026-11-21",
    title: "Shifts can be edited",
    summary: "If you manage shifts, you can now fix a series or a single shift instead of archiving it and starting again.",
    points: [
      "\"Edit\" next to Archive changes a series' title, description, branch and how many people each shift needs.",
      "Each shift has its own \"Edit\" for its times and, if it needs a different number of people, its own number. A new series default doesn't change a shift with its own number.",
      "If people are already signed up for a shift you move, the form tells you who, so you can let them know. They aren't told automatically.",
      "Before an event's sign-ups open, you can delete a shift or a whole series. After that, archive it as before.",
      "Moving a series to another event is now a \"Move\" button next to Edit.",
    ],
    source: "shift managers can edit a series and a single shift, and delete them before sign-ups open",
  },
  {
    date: "2026-11-15",
    title: "Coordinators can propose someone for any task",
    summary: "Even when a task already has everyone it asked for, a coordinator can propose someone — the task simply grows a slot.",
    points: [
      "The \"Nominate someone\" option in a task's \"Who's on it\" section is now always there for coordinators and current holders, even when the task is full or parked.",
      "On a full task it says so before you confirm, and the task gains a slot for the person you're asking. If they say no, the open slot stays as a visible gap.",
      "Board cards have an \"Ask someone about a slot…\" link in the ⋯ menu that takes you straight to the form.",
      "You can ask to join a task that's parked, if you know you'd unblock it. Whoever joins a parked task — asked, accepted or claiming — joins it still parked, with its check-in date and note as they were, and can press Resume once they've looked it over.",
    ],
    source: "a coordinator can propose someone for a slot on any task — a full one grows a slot",
  },
  {
    date: "2026-11-13",
    title: "You can see a task's empty slots",
    summary: "A task that needs people now shows its open slots, and the board shows filled and empty slots as dots.",
    points: [
      "Every task page starts with \"Who's on it\": who's holding it, any open slots, and anyone shadowing to learn. Requests to join, and the ways coordinators fill a slot, are in the same place.",
      "On the board, a task with up to five slots shows them as dots, so you can spot a gap without opening the task.",
    ],
    source: "a task's slots are visible — empty ones included — on the task page and as dots on the board",
  },
  {
    date: "2026-10-31",
    title: "Editing a task happens on its own screen",
    summary: "Everything that sets a task up — its details, requirements, dependencies, milestones — is in one place, from the task's ⋯ menu.",
    points: [
      "Open a task and choose \"Edit task…\" from the ⋯ menu to change how it's set up: its details, requirements, dependencies and milestones.",
      "The task page itself is for what's happening: claiming, finishing, parking, notes and comments, and ticking off milestones.",
    ],
    source: "a task's config is edited on its own screen, reached from the ⋯ menu, and the task page is a read view again",
  },
  {
    date: "2026-10-25",
    title: "The kitchen counts meals from who's actually there",
    summary: "If you say when you arrive and leave, the kitchen can work out how many are eating each meal.",
    points: [
      "When you say you're coming, you can add what time you arrive and leave, or just say which meal is your first and last. All of it is optional.",
      "If you don't, the kitchen counts you for the days you arrive and leave, and marks those meals as a guess.",
      "The kitchen's headcount can now come from who's coming instead of a typed number, with guests added on top. It shows how it got there, so a cook can see how much is certain.",
      "People who said they're not coming, or who aren't there yet, aren't checked against a meal's allergens. Someone who hasn't said, or might come, still is.",
    ],
    source: "meals can be counted from arrivals and departures, down to the meal if people say, and the dietary check follows who is actually there",
  },
  {
    date: "2026-10-25",
    title: "The Kitchen takes real recipes, and tells the cook what it's been told",
    summary: "You can suggest a recipe with its ingredients and what it contains, see what happened to it, and the kitchen's allergy view no longer guesses.",
    points: [
      "There's a \"Suggest a recipe\" button at the top of the Kitchen. Add what it feeds, the ingredients (leave the amount blank for salt, to taste) and anything it contains. You can still ask for a dish or share a preference.",
      "Your suggestions are listed with how the kitchen decided each, and the reason if it said no. Until they decide you can edit one or take it back.",
      "Allergies, intolerances and foods you'd rather avoid are now three separate questions, and you tick from a list instead of writing a sentence. The cook sees what you ticked, and anything you write under \"Other\" exactly as written.",
      "Only the people cooking can see allergies and intolerances. Foods you'd rather avoid are only ever a count, never your name.",
      "The Kitchen page has tabs for the menu and your suggestions. If you're cooking, there are two more: what everyone has told the kitchen, and the shopping list.",
    ],
    source: "the Kitchen takes real recipes from members, reads allergy answers by what was ticked rather than guessing at prose, and stops being one long form",
  },
  {
    date: "2026-10-14",
    title: "Having the person who invited you at your interview",
    summary: "If someone invited you, you can ask them to be at your interview for company, and they can say yes or no.",
    points: [
      "If a member invited you, your page offers to ask them to be there. It's your choice, and only for company: it changes nothing about how anyone decides.",
      "They're asked on their own dashboard, can say no without giving a reason, and aren't told off for it. If they say yes they can say when they're free; the people booking the interview see it, but it never stops a time being booked.",
      "Once a time is booked, your page and the email say who will be there. Administrators can switch the offer off under Settings → Recruitment.",
    ],
    source: "the person who invited an applicant can be at their interview, if the applicant asks and they would like to",
  },
  {
    date: "2026-10-13",
    title: "You choose what your accompanier can see about you",
    summary: "A new member decides whether their accompanier can see more than the basics, and it's only ever for that one person.",
    points: [
      "Your accompanier always sees how you're getting on with what you've taken on. Anything more is yours to choose, on the Your accompanier card on your dashboard: your working style, your contribution overview, and any answers you've said you're happy to share with them.",
      "It's for the person accompanying you now. If someone else takes over, or you ask for someone else, nothing carries over and you're asked again.",
      "Administrators can ask a profile question that only your accompanier can read, such as how you like to be supported. You'd still be asked before anything is shared.",
    ],
    source: "what a new member lets their accompanier see is theirs to choose, to one person at a time, and a question can name the accompanier as its audience",
  },
  {
    date: "2026-10-13",
    title: "Reminders to check in with someone you accompany",
    summary: "When you accompany a new member, your dashboard reminds you when it's a good time to check in.",
    points: [
      "Each accompaniment comes with a few check-ins (by default a hello after three days and a catch-up after a month, plus one before the event if there's one coming). When one's date comes, it shows on your dashboard until you mark it done. Nothing is emailed.",
      "If you take the task on late, the ones already past just say they were due. Nothing is held against you if one sits.",
      "Administrators can change the list, or empty it, under Settings → Recruitment → Accompaniment.",
    ],
    source: "check-ins are milestones on the accompaniment task, from a short list the community edits, due on the accompanier's dashboard until they say they're done",
  },
  {
    date: "2026-10-13",
    title: "You might be asked to accompany someone new",
    summary: "If you invited, vouched for or interviewed a new member, you may see a note asking if you'd like to accompany them.",
    points: [
      "When a new member joins and nobody is accompanying them yet, the people with a reason to be asked each see a note on their own dashboard that says why: you invited them, you vouched for them, or you said yes after their interview.",
      "\"I'll accompany them\" takes the task on. \"Not me\" just hides the note for you: nobody is told, and nothing is held against you.",
      "People coordinating can see everyone who was thought of, and why, when they're finding someone, and the person asking can start with them.",
    ],
    source: "suggestions say why: everyone with a reason is suggested for a new member's accompaniment, and a suggested person can say it isn't for them",
  },
  {
    date: "2026-10-13",
    title: "New members always know who is accompanying them",
    summary: "Someone is named to accompany each new member, the new member is told, and they can ask for someone else.",
    points: [
      "When you join, someone from the community is named to accompany you: a person to ask questions of and check in with while you find your feet. You're told in your welcome email, on your first screen and on a card on your dashboard, and you get an email as soon as somebody has taken it on.",
      "If it isn't a good fit, press \"Ask for someone else\" on that card. It goes back to being open, with a plain note that it's about the fit, and nobody is marked down for it.",
      "It lasts for a set time (90 days unless your community says otherwise), or until your accompanier marks it done. Administrators can switch it off, say who may do it, and change how long it lasts, under Settings → Recruitment → Accompaniment.",
    ],
    source: "accompaniment is a thing of its own: made when a member is, told to the member, and theirs to say isn't working",
  },
  {
    date: "2026-10-13",
    title: "Events are funded by the community's budget, and settled when they close",
    summary: "An event can ask the community's budget for what it is short, and closing an event settles its money.",
    points: [
      "If an event's plan costs more than members are asked for, its budget's owner can ask the community's budget for the difference. It's a proposal like any other, and the people coming to the event count as backing it, so a small gap needs no one else.",
      "When it's approved the money moves at once. If it is approved for less than was asked, only that much moves, and the owner sees what is still left to cover.",
      "When an event closes, its budget is settled. Whatever is left goes back to the community's budget.",
      "If an event spent more than it had, nothing is quietly absorbed. A proposal asks the community whether to cover the overspend, and whatever isn't covered stays visible on the event's books with nothing more asked of anyone.",
      "Closing an event whose budget isn't settled now warns you, and tells you what it still holds or owes.",
    ],
    source: "Budget funds events from the community's budget, and settling an event closes its books",
  },
  {
    date: "2026-10-13",
    title: "Asking for and recording contributions",
    summary: "An event can say what each person is asked to give, and anyone can record what they have paid in.",
    points: [
      "The owner of an event's budget can set what each person is asked to contribute. It's an average, not a bill: give what you can. The page shows roughly what the plan works out to per person to help them choose.",
      "If you've paid something in, record it from that budget's page, with a note of how or where. The owner confirms it before it counts. You can also give to the community's own budget the same way.",
      "Everyone can see how much has been paid in and by how many people. Only the owner can see who paid what, and you can always see your own.",
      "There is now a page of everything you've contributed, across events and the community's budget, with what became of each payment. Nobody else can see it.",
      "You can contribute to an event you're not going to. The ask is worked out from the people who are coming, but it isn't enforced on anyone.",
    ],
    source: "Budget asks for contributions: the owner sets the ask, members record what they paid in, and each sees everything they've given",
  },
  {
    date: "2026-10-13",
    title: "Record what was actually spent",
    summary: "Budgets now keep track of money that really came in and went out, not just the plan.",
    points: [
      "If you paid for something out of your own pocket for an event, add it as an expense with a note about the receipt. The budget's owner confirms it before it counts, and marks it paid back once you've been reimbursed.",
      "Everyone can see an event's totals: what came in, what was spent, the balance, and for each approved proposal how much of it has been spent. Only the owner and the person concerned can see an individual expense.",
      "The community's own budget shows its balance, how much is set aside for spending that has been approved, and how much is free. Only its owner can record entries in it.",
      "Entries are never changed or deleted. A mistake is corrected with an opposite entry, and the original stays in the list marked as reversed.",
      "When an approved proposal has been spent, or won't be, its owner can close it, and whatever was left of it is free again.",
    ],
    source: "Budget keeps a ledger: expenses with receipt notes, the community's balance, and what approved spending still holds back",
  },
  {
    date: "2026-10-12",
    title: "Joining: people arriving together, and a tidier back end",
    summary: "If you're applying with someone you can now say so from your own page, and the old intro-call machinery is gone.",
    points: [
      "On your own page, \"Applying with someone?\" makes a link for the person you're applying with. When they use it, you're asked whether it's who you meant. If both of you are waiting for an interview, the people looking after joining can offer you one interview between you — you each still get your own recommendation.",
      "The team can also link two people they know are coming together, from the Recruitment page; one of the two confirms it on their own page.",
      "Your recruitment subscription is yours alone now: it no longer switches itself off after a few interviews you didn't offer times for.",
      "The old intro-call link is retired — the interview is arranged from the person's own page before anyone decides.",
    ],
    source: "the clean-up: the legacy intro call, the lapsing subscription and the old columns are gone",
  },
  {
    date: "2026-10-12",
    title: "Signing in with your community's account system",
    summary: "If your community signs in through its own provider (Zitadel), being admitted can now set that account up for you — and signing in no longer makes a second copy of you.",
    points: [
      "An administrator can turn on creating a sign-in account when someone is admitted: the provider emails them to set up how they sign in, and Orchard gives them the role. If the provider is down, they're admitted anyway and an administrator sees what's left, with a button to try again.",
      "Signing in at the provider no longer creates a duplicate member when you already have one. If you were admitted here and the provider has confirmed your email, you're connected automatically. Otherwise an administrator is asked to connect you — you're told so when you try.",
      "Optionally, only people admitted here can join through the provider, and leaving takes the role back.",
      "Administrators can remove an empty member — a duplicate or a test account — as long as nothing is attached to them. If something is, it tells you exactly what.",
    ],
    source: "the sign-in provider: admitted means they can sign in, and a sign-in is never a duplicate",
  },
  {
    date: "2026-10-12",
    title: "Settings: only what your lanes need",
    summary: "The recruitment settings stop asking about things none of your lanes uses.",
    points: [
      "If none of your lanes asks for an application or an interview, the application and evaluation settings are replaced by one line saying so — and come back the moment you add a lane that needs them.",
      "The application form, the interviewers' availability threshold and the interviews door only appear when a lane asks for an application or an interview.",
      "The Community check settings — how long a window stays open, who settles a concern, and what it takes to overrule one — only appear when a lane announces arrivals to the community or your decision rules can open a wider discussion.",
      "A conversation-only lane now works end to end: the people who took part in the call report on the person, and a decision follows, without an application to read.",
    ],
    source: "the recruitment settings show only what the lanes in play need",
  },
  {
    date: "2026-10-12",
    title: "Joining: one community check, and one way to raise a concern",
    summary: "When the community has a say in someone's arrival, it's the same window and the same page whichever way they came.",
    points: [
      "Anyone in the community can raise a concern about an arrival that is open to one — from the new Community check page, under Recruitment. You don't need to be subscribed to anything. The only person who can't is whoever invited them.",
      "A concern holds their arrival until the mediation team has talked it through. A clock never ends it, nobody is refused by a timer, and nothing admits someone over a concern that stands.",
      "Who raised it stays hidden from the person, from whoever invited them and from the people who read their application. You can withdraw your concern at any time.",
      "The mediation team can now also ask for more: an application, and a conversation if they want one. The person is emailed what's being asked (never why), fills in the application on their own page, and then goes through the ordinary steps — read, interviewed, decided.",
      "The recruitment holders no longer have a button to close a wider discussion. It ends by itself when nobody has raised a concern by the deadline, or when the mediation team has settled the ones that were raised.",
      "If something goes wrong while an outcome is being applied, the next look at the window finishes it, rather than the outcome being lost.",
    ],
    source: "one community check, one way to raise a concern, and the body can ask for more",
  },
  {
    date: "2026-10-12",
    title: "Joining: the conversation comes before the decision",
    summary: "People who are interviewed are interviewed first, and the decision is made from the reports of the people who met them.",
    points: [
      "A lane with an interview now sets one up as the person arrives, on their own page — they paint when they're free, and nobody sees anyone else's times until one is booked.",
      "Recruitment holders offer their own times once, under Recruitment → Your interview availability: a grid for the next two weeks that counts for every interview automatically. A time is only offered for booking when the person and enough of you offered the same one.",
      "A holder books it — any holder, not only whoever started the poll — and the person is emailed the time. The people who offered that time are the ones on the call, and they write the reports afterwards.",
      "Without an interview, any holder who reads an application can report on it, as before.",
      "How reports decide is four choices in settings instead of a list of rules; how many reports a lane needs is on the lane.",
      "While conversations are paused, people wait at that step rather than skipping it, and the recruitment page says who is waiting on whom.",
    ],
    source: "the interview comes before the decision, and the holders offer their own times",
  },
  {
    date: "2026-10-12",
    title: "Back the spending you want funded",
    summary: "Budgets no longer run in rounds or ask everyone to rank. Anyone proposes spending whenever they like, other members back it, and the budget's owner approves what has been backed.",
    points: [
      "Propose spending at any time, in an event's budget or in the community's own. The proposal needs the people behind it that the community has decided on, and your own proposal counts as the first.",
      "Press \"Support this\" on a proposal you want funded, and press it again to take it back. You can't support your own, because you're already behind it.",
      "A community can set how much money each person behind a proposal stands behind. A small proposal then needs nobody else, and a large one needs several people. Left unset, the budget's owner decides alone.",
      "The owner can approve a proposal up to what is backed, or decline it with a reason you can read.",
      "An event's budget shows its plan: fixed costs plus what has been approved, and roughly what that comes to for each person. You can say how much you'd contribute; only you and the owner see your figure, and everyone sees the total.",
      "The ranked vote and the owner's confirmation step are gone. The owner can mark a budget done whenever its plan is settled.",
    ],
    source: "Budget decides spending with backed proposals: no rounds, no ranking, no confirmation, for events and the community alike",
  },
  {
    date: "2026-10-12",
    title: "Every event has its own budget",
    summary: "An event's budget is made with the event, so there is nothing to start, and two events running together each have theirs.",
    points: [
      "Creating an event creates its budget, named after the event, with the previous event's fixed costs carried over as a starting point. There is no longer a \"start a budget period\" step for an event.",
      "Two events running at the same time each have a budget. Before, the second one had to wait until the first was confirmed.",
      "Proposal deadlines are optional. With none, proposals stay open until the budget's owner closes them, and the owner can add or remove a date whenever proposals are open.",
      "The community's own budget, for spending outside any event, has its own page, reachable from each event's budget and back.",
      "The calendar and your dashboard now show every running budget, each linking to its own event, instead of only the newest.",
    ],
    source: "Every event has its own budget: made with the event, optional deadlines, and one per running event",
  },
  {
    date: "2026-10-11",
    title: "Joining: members' word can skip the rest",
    summary: "A lane can say that a few members vouching for someone is enough, and nobody has to wait for it.",
    points: [
      "Under Settings → Recruitment, a lane with an application or an interview can add \"let members' support skip the rest\" and a number. When that many members have said they know the person — or think they'd fit — the rest of the process is skipped and they're admitted.",
      "It never makes anyone wait. The person goes through the lane as normal, and if nobody vouches, nothing changes. It replaces the old \"one more member's word\" option, which did make people wait.",
      "Everyone going through an application or interview gets a link to send to members who know them, on their own page. A member who opens it says how they know the person, once. The person who invited them can't be counted again.",
      "People reading an application see who has vouched for them, and can add their own word from the applications list without needing the link. You can also ask members by name to look — they each get their own email, and no deadline.",
      "It never skips past a concern someone has raised. That is always settled by the mediation team first.",
    ],
    source: "the support shortcut: members' word skips the rest, alongside the path and never past a concern",
  },
  {
    date: "2026-10-11",
    title: "Budget and Shifts: propose from the top of the page",
    summary: "Both pages have a main button at the top that opens the form on its own, and Shifts says what things mean in plainer words.",
    points: [
      "On Budget, \"Submit a proposal\" opens the form on its own.",
      "On Shifts, \"Add a shift series\" opens a form with a short explanation of each choice. The box that asked you to paste a task's ID is gone.",
      "To turn a task into a recurring shift, use \"Make this a recurring shift…\" in the task's menu. It opens the form with the task's details filled in, so you can check them first.",
      "Shifts uses plainer labels: \"Sign-ups not open yet\", \"Move to\", \"Add dates\", and a tag on shifts you're signed up for.",
      "Opening the app's address while you're logged in takes you straight to your dashboard.",
    ],
    source: "Budget and Shifts: proposing from the header, plain wording on Shifts, and the front door skips for logged-in members",
  },
  {
    date: "2026-10-10",
    title: "Joining: a full event waits instead of turning people away",
    summary: "An invitation now respects the same doors as an application, and someone approved for an event that has filled up waits for room.",
    points: [
      "Opening an invitation link used to check no door. It now says so, in a sentence, when invites are closed, an event's joining period is over or the event is full — and the link is kept, so it works again when the door reopens.",
      "A closed interviews door no longer turns anyone away at the entrance. People wait at the interview step until interviews reopen.",
      "If someone is approved for an event that has since filled up, they're told they're in as soon as there's room, and they become a member then. Room appearing — a higher capacity, someone no longer coming, an invitation revoked — admits whoever waited longest.",
      "On an event's page, whoever can run the event sees who is waiting and can admit someone anyway.",
    ],
    source: "doors checked everywhere somebody enters, and a place in an event taken at admission with a waitlist",
  },
  {
    date: "2026-10-09",
    title: "Joining: lanes you define, and a page for the person joining",
    summary: "A community now defines only the ways of arriving that it needs, and everyone who is on their way in has a private page showing where they are.",
    points: [
      "Settings → Recruitment has lanes instead of four fixed rules. An invite lane takes invitations from members who said they know the person, think they'd fit, or neither; a public lane has its own application address. Each says in a sentence what it does, and a set that would leave some invitation with nowhere to go can't be saved.",
      "An event chooses which lanes it opens (on its own page) instead of changing a lane's rules, so a different process for one event is a different lane. An invitation the event has no lane for is refused when it's sent, and says why.",
      "Nobody is a member until they're admitted. Someone who applies, or is invited into a community check or an interview, gets a private page and an email with its link, showing where they are in plain words and letting them stop at any time. Being accepted emails them again.",
      "An application form needs a question marked as the applicant's name and one as their email, or it can't take applications. An address that is already a member, or already in the process, is told so before anything is stored.",
      "Nominations (one more member's word) are gone from lanes for now; the support shortcut that replaces them is coming.",
    ],
    source: "the admission funnel's foundations, finished: one source of lanes, one admission function, a page for the person",
  },
  {
    date: "2026-10-09",
    title: "Proposing a session, and a clearer time grid",
    summary: "Proposing is a button at the top of the programme page, proposals show who made them, and the time grid is easier to read.",
    points: [
      "The programme page has a \"Propose a session\" button at the top. It opens the form on its own, and Cancel takes you back.",
      "Each proposal from another member says who proposed it, as well as who is hosting.",
      "On the grid where you paint when you could do a session, each day now runs from 06:00 to 06:00. A late-night session stays with the evening before instead of splitting across two columns.",
      "A short event gets wide columns that fill the page, and the dates above each column are no longer cut off.",
    ],
    source: "proposing a session is the programme page's primary action, proposals say who made them, and the painting grid runs 06:00 to 06:00",
  },
  {
    date: "2026-10-09",
    title: "Say which proposed activities you'd come to",
    summary: "The programme page now lists activities members have proposed that aren't scheduled yet, so you can tell the planner what you'd turn up for.",
    points: [
      "Under \"Proposed by others\", press \"I'd come\" or \"Maybe\" on anything that appeals. Press it again to take it back.",
      "It isn't a vote. Nothing is approved or turned down by it — it tells whoever is planning the programme where the interest is.",
      "Everyone sees how many people are interested. Only the person who proposed an activity, and whoever is planning the programme, can see who.",
      "You can't respond to your own proposal, and an activity stops taking responses once it has been confirmed and published or declined.",
    ],
    source: "members say which proposed activities they'd come to",
  },
  {
    date: "2026-10-09",
    title: "Times show on your clock",
    summary: "Deadlines and timestamps are written in your own time zone, and say which one when it matters.",
    points: [
      "Until now the app wrote times in the server's zone, which was the same for everyone. They now follow your time zone, or the community's if you haven't set one.",
      "Deadlines name their zone, for example \"Oct 9, 2026, 15:04 GMT+2\", so there's no doubt which clock they're on.",
      "In a scheduling poll, the grid you paint, the results and the confirmed time are all on the same clock.",
      "Dates with no time of day, such as a phase's start or a meal's date, are the same day for everyone and haven't moved.",
    ],
    source: "deadlines and timestamps show on the viewer's clock, not the server's",
  },
  {
    date: "2026-10-09",
    title: "Shifts and the programme run on the venue's clock",
    summary: "A shift or session is at the same hour wherever you're looking from, and organisers type times on the event's clock.",
    points: [
      "Shifts and programme sessions are shown on the event's time zone, which falls back to the community's. A 09:00 shift is 09:00 at the venue for everyone.",
      "A weekly shift now stays at the same hour across a clock change. Before, it could drift an hour.",
      "When someone sets a deadline or window, such as the budget deadline, an invite's expiry or when joining closes, they type it on the event's clock and the form says which. Everyone else sees it on their own.",
    ],
    source: "shifts and the programme read on the venue's clock, and deadlines are typed on the event's",
  },
  {
    date: "2026-10-09",
    title: "The calendar follows your time zone",
    summary: "Set your time zone on your profile and the calendar puts deadlines on the right day for you.",
    points: [
      "Your profile has a Time zone field. Leave it blank and the calendar uses the community's.",
      "If your browser is in a different zone from the one the calendar is using, it asks once whether to switch. Saying no remembers your answer until your browser's zone changes again.",
      "Shifts and programme sessions stay on the day they fall on at the venue. If the venue is on a different clock from yours, the entry shows its time there.",
      "Dates with no time of day, such as phase boundaries and your own calendar entries, haven't moved.",
    ],
    source: "the calendar reads in each member's own time zone, and asks before adopting the browser's",
  },
  {
    date: "2026-10-09",
    title: "Proposing a session: paint when you could do it",
    summary: "You mark the times you're free on a grid, and the planner picks the start. Events also have a time zone.",
    points: [
      "When you propose a session, you no longer type start and end times. Set how long it runs, then click or drag on the grid to paint the half-hours you could do it in.",
      "The grid shows how many different start times that leaves, so you can see how much room you've given the planner. Paint more if it's tight.",
      "The planner sees everyone's painted times together and can tell whether one stretch of time could hold everything still to be placed.",
      "Two sessions are only flagged as clashing when they can't both fit in the times painted. Two proposals that could simply run one after the other are left alone.",
      "Times on the grid are the event's own time zone, set under Settings, so a session proposed for 14:00 is 14:00 for everyone. An event with no dates yet has nothing to paint against.",
    ],
    source: "programme proposals paint when they could run, and an event has a time zone",
  },
  {
    date: "2026-10-08",
    title: "Tasks that need approval are approved by coordination",
    summary: "On a task marked \"requires approval\", the first person to claim it now needs approval too, and coordination decides.",
    points: [
      "Before, the first person to claim an unclaimed \"requires approval\" task simply got it, and could then approve everyone after them. Now a request goes to that task's coordination first.",
      "Coordination can approve a request without holding the task, so a request no longer gets stuck when everyone holding the task has left.",
      "If nobody coordinates that part of the community yet, nothing changes: the task is claimed directly and a current holder approves.",
      "Someone shadowing a task can no longer approve or decline requests to join it, and nobody can approve their own request.",
    ],
    source: "a `coordination_approved` task is approved by its coordination, including for the first claim",
  },
  {
    date: "2026-10-06",
    title: "A tier is something you ask for",
    summary: "You can no longer tick a tier onto your own profile. Someone who can vouch for it confirms.",
    points: [
      "Tiers can unlock things — who can read a sensitive answer, who can start an event — so a tier you added to yourself would have been a way to give yourself access.",
      "On your profile, the Tiers section now has an \"Ask to join\" button for each tier. Asking gives you nothing until an Admin, or someone already in that tier, confirms.",
      "People who can confirm see the request on their dashboard, with Confirm and Decline buttons. If a request isn't confirmed, your profile says so and you can ask again.",
      "You can leave a tier whenever you like, and the tiers you already hold are unchanged.",
      "Opening Admins or View-as to every member now asks for a confirmation that can't be skipped.",
    ],
    source: "a manual tier is asked for and confirmed, and opening Admins or View-as needs a confirmation the server checks",
  },
  {
    date: "2026-10-06",
    title: "Sensitive questions are only asked once you've joined",
    summary: "An application can't ask a sensitive question any more, and the documentation is clearer about what's built.",
    points: [
      "A sensitive question can't be put on an application form. It's asked when you first join, where you're shown who can read your answer before you give it.",
      "If the community ever removes its last Admins task, settings open to every member again rather than locking everyone out — and removing the last one asks you to confirm first.",
      "Opening conflict reports to every member now tells you how many existing reports that would show people, and asks you to confirm.",
      "While someone is viewing as another member, nothing can be changed — including by routes that previously let it through.",
      "Pages in the documentation that described things not built yet now say so, with a \"Planned — not built yet\" label.",
    ],
    source: "a form can't ask a sensitive question, the last Admins grant is a way out and not a trap, REST writes respect View-as, and the docs stop describing things that don't exist",
  },
  {
    date: "2026-10-06",
    title: "Your first login asks what you'd like to be called",
    summary: "The roster was a list of email prefixes. Now each person is asked, once.",
    points: [
      "The first time you log in you land on a short welcome screen instead of the dashboard. It asks what to call you — pre-filled with what we guessed, so fixing \"t.doe\" into \"Toby\" is one edit.",
      "It also shows each of your contact methods, including the email you signed in with, and who can see each one, so you decide that rather than finding it out later. You can add another way to reach you, and the languages you speak.",
      "Nothing on it is required except a name, and \"Skip for now\" is always there. It never comes back on its own, and all of it stays editable on your profile.",
      "Signing in with a login link now also confirms that address as yours, so the profile no longer offers to \"send me a confirmation\" for an address you just proved.",
      "Redeeming an invite with an address you already use for signing in now takes you to your existing account instead of making a second one.",
    ],
    source: "a first-login screen, and the name a member is actually called",
  },
  {
    date: "2026-10-06",
    title: "Overruling a concern now takes the people who hold the role",
    summary: "The exception to \"a concern stands\" was one person's click. It's now the whole threshold.",
    points: [
      "If mediation can't clear a concern, it stands and the person doesn't join. The one exception is an overrule — and it now needs the number of the mediation body your community set, not just one of them.",
      "Each person on the body adds their own support and their own reason. Until enough have, the concern stands and the queue shows who has supported it so far.",
      "The permanent record names everyone who supported an overrule and what they said.",
      "Changing an event's own admission rules is now limited to whoever can start an event; it was open to any member who knew how to ask.",
    ],
    source: "an audit's three real faults — event admission rules, the overrule threshold, a migration that only worked on empty databases — and the suite runs in CI",
  },
  {
    date: "2026-09-29",
    title: "The three-dot menu works on your phone",
    summary: "The actions were there the whole time. They were just off the side of the screen.",
    points: [
      "Tapping the three dots on a task, the board or a member list now shows you all the actions, instead of opening an empty-looking menu.",
      "A menu that doesn't fit above or below its button now opens the other way, or scrolls, rather than running off the bottom of the screen.",
      "The menu keeps up with the page when you scroll, and with your phone when you turn it.",
    ],
    source: "the ⋯ overflow menu is unusable on a phone",
  },
  {
    date: "2026-09-29",
    title: "The Library explains Orchard now",
    summary: "How the tool works, how to use it, and why it behaves the way it does.",
    points: [
      "The Library has a new section for documentation about Orchard itself: how to use it, how it's built, and the reasoning behind the settings and controls that don't explain themselves.",
      "There's a 'What's new' list alongside it, describing what changed in terms of what it means for you rather than what changed in the code.",
      "It's read-only. None of it can be edited or deleted from inside the app, and it's the same on every installation.",
    ],
    source: 'the Library gets a documentation section, and the "why" moves out of the interface',
  },
  {
    date: "2026-09-29",
    title: "The coordination view is a dashboard now, and Claim is a button again",
    summary:
      "A page of numbers you can act on, and one question that had quietly become a wall.",
    points: [
      "The coordination view was two flat lists that weren't about any one task. It's now a set of panels, each answering a single question a coordinator opens it to ask: what's unclaimed in my scope, what's waiting on me, what needs an owner, what's flagged, what nobody's answered.",
      "Claiming an unclaimed or flagged task as a coordinator asks you first whether there's someone better suited. That question used to appear the moment you looked at a task rather than when you tried to claim it, which turned it into a permanent banner on every task in your scope.",
      "\"Ask someone instead\" now sends a real nomination. It used to write a name to a field nothing in the app read back, so the person was never told and the coordinator didn't see it again after a reload.",
      "\"Put it in front of the coordinators\" now reaches every coordinator, not just the ones covering your branch — which is the whole point of the button. It's visible to the whole community too, because that's a disclosure and shouldn't look like a private nudge.",
      "If a coordinator suggests someone for a task, that suggestion now survives the task actually being created, which is the moment someone could act on it.",
    ],
    source: "the Coordination view becomes a dashboard, and the self-assign check stops being a wall",
  },
  {
    date: "2026-09-29",
    title: "You're told who is reading a sensitive answer, and can say yes to some of them",
    summary: "Consent is asked per group, and unticking a box now takes something away.",
    points: [
      "Answering a sensitive question now states who can read it, whether a crisis could reach it, and whether your answer counts in a published community figure — above the field, not on a settings page somewhere.",
      "If more than one group can read a question, you get a box per group. You can accept the kitchen team and decline next year's welfare team, which one combined box didn't let you do.",
      "Un-ticking a box now removes that group's access rather than doing nothing. Previously the control could only ever add, so there was no way to narrow sharing once you'd agreed to something.",
    ],
    source: "a member is told who is reading, and gets to choose which of them",
  },
  {
    date: "2026-09-29",
    title: "Settings that say what they're set to",
    summary: "A long list of checkboxes is now a list of statements you can read.",
    points: [
      "Every settings card now states the current value of what it controls, without opening anything.",
      "A full editable form per question was the right editing surface and the wrong listing surface — with twenty questions the page was twenty forms, and the only way to find one was to read past all of them.",
      "Every member can read the settings now. Only Admins can change them.",
      "Changes to community settings leave a record of what actually moved.",
    ],
    source: "who joins, how, and what the community decides — plus a settings screen you can read",
  },
  {
    date: "2026-09-29",
    title: "A dropdown that saves and stays saved",
    summary: "A bug that could make a successful save look like it had been rejected.",
    points: [
      "On 24 pages, a saved dropdown would revert to its previous value on screen immediately after saving. The save had worked; the display just hadn't updated.",
      "If something you changed in Settings appeared not to stick, this is why. Nothing you did was wrong.",
    ],
    source: "a saved dropdown no longer reverts on screen — 23 more sites, and the diagnosis the first commit didn't carry",
  },
  {
    date: "2026-09-28",
    title: "A question's audience lives on the question",
    summary: "Who may read a sensitive question is now one thing, on that question, rather than a separate screen.",
    points: [
      "The separate \"Access rules\" settings section is gone. Restricting a sensitive question is now done on the question itself, in one step, instead of creating the question and then going to find the rules.",
      "Marking a question sensitive is now a one-way door. Turning it off would make every answer given so far readable by everyone, including answers people gave while it was restricted — so it can't be done at all rather than being done behind a warning.",
      "A group added to a question's audience after you've answered can't reach your existing answer. You're asked separately, and a no is a no.",
    ],
    source: "a question's audience moves onto the question, and the Access rules section goes",
  },
  {
    date: "2026-09-28",
    title: "Joining, and what the community decided about it",
    summary: "How someone gets in is now stated to the whole community rather than decided quietly.",
    points: [
      "Each way into the community — a personal invite, a vouch, an unmarked invite, a public application — now states its own rule, and those rules are visible to everyone rather than only to whoever handles applications.",
      "A community can now say a particular event isn't open to outside applicants at all, which is the case that didn't have anywhere to be configured.",
      "Someone raising a concern about an arrival can't be waved through. It holds the admission until the point is talked through, and over-ruling it takes a decision the platform won't make for you.",
    ],
    source: "an event's admission rules are stated to the whole community, and a community rule says which events it won't reach",
  },
  {
    date: "2026-09-28",
    title: "The events page is a list of events",
    summary: "One page listing what's coming, instead of one event's settings repeated per open event.",
    points: [
      "Managing an event is now a page you choose from a list, rather than a page that was showing a whole event's settings at once for every open event.",
      "Which event you're looking at is chosen from the same switcher used everywhere else, rather than being implicit in the page.",
    ],
    source: "the events page becomes an index of events, and stops stacking a whole event's settings per open event",
  },
  {
    date: "2026-09-28",
    title: "One control instead of two",
    summary: "The \"Other\" option on a choice field is now a single thing rather than a row and a box that looked unrelated.",
    points: [
      "Picking \"Other\" and then typing into a separate box underneath read as two unrelated controls, and it wasn't obvious that the text only counted if the row above was ticked.",
      "It's now a marker next to the text field, and typing in the field ticks it — so un-ticking it afterwards is a real decision rather than a no-op.",
    ],
    source: '"Other" is one control, not two stacked ones',
  },
];

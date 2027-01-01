# Running Orchard responsibly

For whoever answers for a community's Orchard: its board, and the person who keeps the server running. Orchard holds names, contact details, conflict reports and, if you ask for them, answers about health or sexual orientation. The law expects things of you that software can't do. This page lists them, with a template where one helps.

It is written for the EU's data protection law, the GDPR. It is not legal advice. Your national authority publishes free guidance and usually answers small organisations: [find yours](https://www.edpb.europa.eu/about-edpb/about-edpb/members_en).

**What Orchard already does:** a [privacy notice](#2-publish-your-privacy-notice) written from your settings, a download of each member's own data, leaving, erasure on request, and a nightly clean-up of old data. [`spec.md`](spec.md) describes each of them.

## Before real people's data goes in

- [ ] An organisation is responsible, not one person ([1](#1-who-is-responsible))
- [ ] The privacy notice is published ([2](#2-publish-your-privacy-notice))
- [ ] You have an agreement with every company that handles the data ([3](#3-agreements-with-the-companies-you-use))
- [ ] The record of what you do with data is filled in ([4](#4-the-record-of-processing))
- [ ] If you ask sensitive questions: you have written down the risks ([5](#5-sensitive-questions-weigh-the-risks-first))
- [ ] Two people know what to do if data leaks ([6](#6-when-something-goes-wrong))
- [ ] Somebody reads the address people write to, and knows how to answer ([7](#7-when-somebody-asks-about-their-data))
- [ ] Backups run every night, are copied elsewhere, and old ones are deleted ([8](#8-backups))

## 1. Who is responsible

One Orchard belongs to one community, and that community is the **controller**: it decides what is collected and why, and answers for it. The people who write Orchard are not involved and never see your data.

An informal group usually can't sign a contract or be held responsible as a group. The responsibility then tends to fall on individuals, often whoever rents the server. Register as an association, or as whatever your country offers, before you collect real data. In the privacy notice, give the organisation's legal name and address.

Decisions about *what to collect* belong to the organisation's board, and not to whoever happens to hold the Admins task. Holding a task in Orchard gives access; it doesn't make somebody legally responsible.

## 2. Publish your privacy notice

Settings → Voice → Privacy notice. Orchard suggests the whole text and leaves a blank where only you know the answer. Any member can edit the draft. An administrator publishes it, and it can't be published with a blank left.

You need to know:

- the legal name and address, and the address people can write to
- who hosts the server, and in which country
- who delivers your email, if it isn't Brevo
- which of these companies keep data outside the European Economic Area, and what protects it there
- how long you keep backups ([8](#8-backups))
- your national authority

When Orchard changes what it does with data, administrators are asked to check the notice again. Do so: a published notice is a promise you made.

## 3. Agreements with the companies you use

A company that handles the data for you is a **processor**, and the law asks for a written agreement with each (Article 28). Most publish a standard one, called a *data processing agreement* or DPA. Often it is part of the terms you accept; sometimes you have to sign it in your account. Keep a copy.

| Who | When it applies | Where to look |
|---|---|---|
| The server's host | always | its legal pages or your account, under "DPA" or "data processing" |
| Email delivery | always, unless you run your own mail server | Brevo: the [appendices of its terms](https://www.brevo.com/legal/termsofuse/). Another provider: its legal pages |
| Single sign-on | if you use it and somebody else runs it | Zitadel Cloud: [its agreement](https://zitadel.com/docs/legal/data-processing-agreement) |
| Where copies of backups go | if that is another company | its legal pages |

For each one, ask:

- Where is the data kept? Inside the European Economic Area is simplest.
- If it is outside, does the European Commission recognise that country as safe, or does the agreement include its *standard contractual clauses*?
- Which other companies do they use?

Two that don't fit this table:

- **Push notifications** go through the service of each member's browser (Apple, Google, Mozilla and others), encrypted. You have no contract with them; the notice mentions them.
- **AI assistants** are connected by members themselves. What one reads goes to the service that member chose, other people's data included. Decide in Settings → Connected agents whether you want that at all, and say so in the notice there.

## 4. The record of processing

Article 30 asks for a list of what you do with people's data. Small organisations are exempt from part of this, but under the long-standing rule not if they handle sensitive data. That exemption was being widened while this page was written (January 2027), so ask your authority what applies today. Keep the record anyway: it takes an hour, and the notice, the risk assessment and a breach report all lean on it.

Copy this, delete what you don't use, and keep it with the organisation's papers. Look at it once a year, and when you turn on a module or change a provider.

> **Controller:** *legal name, address, email*
> **Last reviewed:** *date, by whom*

| What for | Whose data | What | Legal basis | Who receives it |
|---|---|---|---|---|
| Running the community | members | name, contact details, languages, answers to open questions, tasks, shifts, events, what they write | agreement with the member | other members |
| Invitations | people invited | name, email address | legitimate interest | whoever invites them, administrators |
| Sensitive answers | members | *list your questions: allergies, health, orientation …* | explicit consent | *the audience each question names* |
| Emergencies | members, the relatives they name | emergency contact details, the answers marked for emergencies | vital interests | any member, each time recorded |
| Food | members | what they eat and can't eat | consent | everybody, or *the audience the question names* |
| Applications | applicants | name, email address, application, notes, vouches, the decision | steps before an agreement | *the members who handle applications*; all members may see the name and be asked whether they know the person |
| Messages from the public form | whoever writes | the message, how to reach them | legitimate interest | *the members who answer* |
| Support and follow-up | members | requests left unanswered, when support looked at the app as them | legitimate interest | coordinators, support |
| Money | members | what they paid, are owed and pledged | legitimate interest | *who handles the budget* |
| Conflicts and safety | members, anyone a report names | reports, objections, concerns | legitimate interest | the conflict team; for objections, whoever handles them |
| Sign-ins without an account (single sign-on only) | whoever tried | name, email address | legitimate interest | administrators |
| Photos on the public site | the people in them | the photo | their agreement | everybody |
| Problems reported from the app | members | the message, name, email address, page and browser | legitimate interest | whoever keeps the server running |

Then, for all of them:

- **Companies that handle it:** *host, email, sign-in, backup storage*, as in the notice.
- **Outside the EEA:** *none, or which and what protects it.*
- **How long:** as the privacy notice says. What the nightly clean-up deletes is fixed in Orchard. Conflict reports and objections have no end date; decide on one here, for example "reviewed every January".
- **How it is protected:** encrypted connections; no passwords, members sign in with a link by email or single sign-on; access follows the tasks somebody holds; reading emergency details, and looking at the app as somebody else, are recorded; a locked-down server (`scripts/harden.sh`); private backups. *Add: whether the server's disk and the backups are encrypted, which Orchard doesn't do for you.*

Check the legal basis against your own situation. These follow Orchard's suggested notice, so if you change one here, change it there. Where the law makes you keep accounts, that is a legal basis of its own.

## 5. Sensitive questions: weigh the risks first

Health, sexual orientation, religion, political opinions and ethnic origin are protected more strictly (Article 9). The first question is whether you need the answer. The kitchen needs to know about allergies. Almost nobody needs a diagnosis.

If you do ask, write down the risks first. This is called a *data protection impact assessment* (Article 35). It is compulsory where the risk to people is high, and sensitive data about people who depend on you is a strong sign of that. Authorities publish lists of when it is required. If you are unsure, do it: a page is enough for a small community.

Copy this:

1. **What do we ask, of whom, and who reads it?** *One line per question, with its audience from Settings → Profile & Privacy.*
2. **Why do we need it?** *What would go wrong without it? Would a less personal question do, such as "what can't you eat" instead of "what condition do you have"?*
3. **What could happen to somebody if it got out, or was read by the wrong member?** *Think of being outed, of a job, of a former partner in the same community.*
4. **What limits that?** *For example:*
   - *Answering is a choice, and nobody is treated differently for declining.*
   - *The audience is as small as it can be.*
   - *Few people hold the Admins and Support tasks and the server's password.*
5. **What is left, and do we accept it?** *Decided by, on, next review.*

If the risk stays high whatever you do, you have to ask your authority before you start (Article 36).

Know these about Orchard when you fill it in:

- **Boxes start ticked.** Beside a sensitive question, each audience that may read the answer is ticked already, and the member unticks it. Consent is meant to be an active choice, so tell members about this when they join, and weigh it under 4.
- **Support sees everything a member sees**, sensitive answers included. Each time is recorded, and the member finds the date in their downloaded data. If you open the Support permission to everyone, every member can.
- **In an emergency, any member can open** the details and answers marked for it. They have to give a reason if there are answers to read. The person sees it on their dashboard; no email or notification is sent.
- **Whoever runs the server can read the whole database.** Choose them, and limit their number, accordingly.

## 6. When something goes wrong

A breach is any loss, leak or unwanted change of people's data: a stolen laptop with a backup on it, an administrator's email account taken over, a question set up with the wrong audience, a server lost without a backup.

**The clock: 72 hours from the moment you know**, weekends included (Article 33). In that time you tell your national authority, unless the breach is unlikely to put anybody at risk. You don't need to know everything by then; report what you have and add to it later. If you are late, report anyway and say why. A company that handles data for you has to tell you about a breach on its side without delay; your clock starts when you know.

Agree on these now, and write them down somewhere other than Orchard:

- **Who decides** whether to report: *two names and phone numbers*
- **Who can stop the server:** *two names*
- **Where to report:** *your authority's page; in France, [the CNIL's](https://www.cnil.fr/fr/notifier-une-violation-de-donnees-personnelles)*

When it happens:

1. **Write down the time** you found out, and everything you do from here.
2. **Keep the evidence.** Save the logs before you update or recreate anything, because they go with the container. They can contain personal data, so keep the file private, and outside Orchard's own folder.

   ```bash
   docker compose logs --no-color --timestamps > ~/incident.log
   ```

   Make a backup too (`./scripts/backup.sh`, without `--keep`), and set it aside: it shows what was there.

3. **Stop it.** If somebody may still be inside, take Orchard offline:

   ```bash
   docker compose stop app
   ```

   **If somebody's mailbox was taken over**, keep Orchard stopped until they have it back. Members sign in through their email, so whoever reads that mailbox can simply ask for a new link. No screen changes the address a member signs in with; if getting the mailbox back takes too long, whoever runs the server can change it in the database (`member_identity.login_email`) and then start Orchard again with a new secret, as below.

   If sign-ins may be stolen, put a new long random `SESSION_SECRET` in `.env` and recreate the app with `docker compose up -d app`. Everybody is signed out. Login links, one-click links in emails, emailed member invitations and connected AI assistants stop working.

   **If the database or a backup leaked**, some links in it still work after that: shareable invite links, applicants' private pages, the links for vouching for them, and the links for joining together. Ask every member to revoke the invite links they made; only they can. No screen renews the others.

   **If `.env` leaked**, also replace the email and sign-in keys, at the company each belongs to. Leave `POSTGRES_PASSWORD` for last: changing it only in `.env` locks Orchard out of its own database, so change it inside Postgres first. New `VAPID` keys mean that everybody has to turn notifications on again.

4. **Find out whose data, and what.** Orchard records changed settings, who held which permission, who opened emergency details, who looked at the app as somebody else, and what connected assistants looked up. It doesn't record who read an ordinary page or a sensitive answer, and the web server keeps no access log. So you often can't prove that nobody looked. Assume they did.
5. **Decide, and tell.** Report to the authority within the 72 hours. If the risk to people is high, tell them as well, without delay and in plain words: what happened, what it can mean for them, what you did, what they can do, and whom to ask (Article 34). Sensitive answers or conflict reports in the wrong hands nearly always count as high.
6. **Log it**, also when you decide not to report (Article 33(5)):

   | Found out | What happened | Whose data, how many | Likely effects | What we did | Reported? If not, why |
   |---|---|---|---|---|---|
   | | | | | | |

If the cause is a fault in Orchard, please [report it privately](../SECURITY.md) so that other communities can be protected.

## 7. When somebody asks about their data

Anybody you hold data about can ask, and not only members: applicants, people who wrote to you, people a report names. They don't have to use the right words or a form.

**You have one month** to answer, free of charge. If a request is complicated you may take up to two months more, but you have to say so and why within the first month. If you refuse, say why within the month, and that they can complain to your authority or go to court (Article 12).

**First make sure it is them.** A reply from the email address you know is usually enough. Don't ask for a passport.

| They want | They can sign in | They can't, or never could |
|---|---|---|
| **A copy** | Profile → Privacy and consent → Download my data | Help them sign in again if you can: their own download holds the most. Otherwise see below |
| **Something corrected** | on their profile | help them sign in again; see below |
| **To be erased** | Profile → Privacy and consent → Leave the community | Settings → Profile & Privacy → Erase a person's data |
| **To change who reads an answer** | on their profile, by unticking who may read it | help them sign in again; see below |
| **To take back a consent** | Profile → Privacy and consent. This stops people reading the answer but doesn't delete it, and it can still be opened in an emergency | help them sign in again; see below |
| **To object, or to pause something** | they write to you | they write to you; you decide, and explain |

**Administrators can't change a member's details or answers.** No screen does that, on purpose. Help the person sign in. If that is impossible, whoever runs the server can change it in the database; make a backup first and write down what was changed. A member who wants one answer gone can replace it with "I don't know yet" or "Prefer not to say", where the question allows that.

**A copy for somebody who can't sign in.** For a member, Settings → Profile & Privacy → Copy a member's data makes a partial one and lists what it lacks, such as sensitive answers and money. For an applicant there is no button: copy out their application and your messages. The notes and evaluations about them are their data too; see the next point.

**What others said about them.** Neither download contains conflict reports, objections, what others wrote about them while they were joining (concerns, evaluations), or who looked at the app as them. Each copy says that this is left out, in the same words for everybody, so it reveals nothing. If somebody asks about it, their right to a copy is real, but it may not harm others (Article 15(4)). So:

- The conflict team decides, or whoever handles applications if it is about joining. Nobody else needs to know that there was a question.
- Consider giving the substance without what would show who said it. In a small community that is often everything.
- If you hold something back, tell them that you may be holding something back to protect others, in words you would also use if there were nothing. Write down your reasons, and ask your authority if in doubt.

**Erasing.** Search by email address, and ask whether they used another one. Read what is shown before you tick it. What they wrote and did stays without their name: comments, pages, votes, money, concerns about safety, and images they uploaded. Tell them so. Afterwards:

- Texts that name them aren't searched. Change those by hand if they ask.
- Delete your own copies: mails, exported spreadsheets, notes.
- If you use single sign-on, look at their account there. At most Orchard takes back the role that lets them into Orchard, and only if that is turned on in settings. The account itself stays.
- A conflict report can be deleted by the conflict team once it is resolved. An objection to somebody holding a task has no such button: whoever runs the server has to do it in the database.
- Answer them. It is part of the month.

**Keep a short list of requests** outside Orchard: date, what was asked, what you did, when you answered. For an erasure, keep only what you need to [repeat it after a restore](#8-backups), and delete that once your backups have rotated.

## 8. Backups

[How to run them](../CONTRIBUTING.md#backups-and-alerts). What matters here:

- **A backup is everything**, unencrypted. Encrypt copies that leave the server, and limit who can open them.
- **Delete old ones everywhere.** `--keep 14` with a nightly run keeps about two weeks, but only on the server. It deletes nothing while uploaded files are missing, and says so, so look at the folder now and then. Apply the same limit wherever you copy them, and to backups made by hand. The privacy notice should state the longest of these.
- **A restore brings erased people back.** After one, repeat every erasure made since that backup was taken, from your list of requests. Members who left by themselves come back too. If the old database survived, the restore keeps it beside the new one, and whoever runs the server can find them there: the rows in `member` whose `left_at` is later than the backup, matched by `id`, because their names are gone. If the server was lost, nothing in Orchard tells you, so write to all members and ask.
- **It undoes other choices too.** Consents taken back, answers deleted, links and AI assistants revoked and tasks handed over since the backup are all as they were. Tell members, and ask them to check their profile.
- **A restore leaves two copies behind**: that old database, and a backup made just before. Delete both once you are sure.
- **Test it** once a month with `restore.sh --check`. Losing everybody's data is a breach too.

## Every year

- Read the privacy notice as if you were joining. Is it still true?
- Go through the record, the risk assessment and the list of companies.
- Look at who holds the Admins, Support and conflict team tasks, who can reach the server, and who can open the backups.
- Go through resolved conflict reports. The conflict team can delete those that no longer protect anybody. A report that was never resolved can't be deleted, and until the person who reported it escalates it, only they and the team member who took it on can see it, so ask the team about open ones.
- Look at your sensitive questions, and archive the ones nobody used. That stops the question being asked; answers already given stay until the member leaves.

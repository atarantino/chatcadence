# How counting works

Rules version 1. Every source (iMessage, WhatsApp, the demo) is counted by the same code with these rules. Any change that can alter a number raises the version, which is stored in each recap.

## Period

- You pick the first and last calendar day. Both are included in full, in one chosen time zone.
- Weeks start on Monday unless you change it. A week that is only partly inside the period still counts as a week and is marked partial.

## Messages

- A message is one post by a person, including a photo or file with no text.
- Not counted: system notices, failed or unsent messages, poll votes, duplicate link previews, and reactions. Each reader removes these before counting.
- The same message ID counts once.
- A message whose author is unknown is reported but not added to anyone's count or the total. It still breaks a silence.
- A **turn** is a run of messages from one person, each within 2 minutes of the last, with nobody else posting in between. Five quick texts are five messages but one turn.

## Conversation starts

- A **start** is the first message after at least 6 hours in which nobody posted. Reactions do not break the silence.
- History from before the period is used to judge the first message in it. The oldest message available is never a start, because what came before is unknown.
- A start is **answered** when someone else posts before the chat next goes quiet for 6 hours.

## Reactions

- One reaction per person per message, or per item when one message holds several photos, as it stood when the history was read. Changing a reaction replaces it. A removed reaction is not counted.
- It counts once for the giver and once for the author, so the two totals always match.
- Both the reaction and the message must be inside the period.
- Reactions to your own message do not count.
- **Inferred** reactions are ones where the source left out who reacted and the reader worked it out. They are left out unless you include them, and always reported.
- Reactions with an unknown giver are reported, never assigned to anyone.
- If a source has no reaction data, reactions are shown as unavailable, not as zero.

## Active days and weeks

You are active on a day, or in a week, if you posted or gave a counted reaction. Receiving a reaction does not make you active.

## Score (optional, off by default)

| Part | Points | Compared with |
|---|---:|---|
| Messages | 35 | the most messages by anyone |
| Active weeks | 30 | all weeks in the period |
| Conversation starts | 20 | the most starts by anyone |
| Reactions given | 10 | the most given by anyone |
| Reactions received | 5 | the most received by anyone |

Points for a part are its maximum times your number divided by the comparison. A part where everyone has zero adds nothing. Without reaction data, the first three parts are scaled up to total 100. Scores are rounded to one decimal, and equal scores share a rank.

You can change the weights. Only their sizes relative to each other matter: they are scaled to total 100, after leaving out any part the source has no data for. Whenever they differ from the ones above, they are shown next to the scores, on the page, the images and in the terminal.

A score only makes sense inside one recap, with one set of weights. It depends on the group and the dates, so scores from two chats cannot be compared. It rewards volume, can be gamed by posting more, and puts people who joined late at a disadvantage. It does not measure friendship or worth.

## Limits

- Only history available on your device is counted. If it begins after the period does, the recap says so.
- If the full member list is not known, only people seen in the chat are listed.
- The numbers cannot show who reads along silently.

## How iMessage is read

The Messages database on this Mac is opened read-only. Tests on message text, such as "is it empty?" or "does it contain a link?", run inside the database, so the text itself is never loaded. For edited messages, a small edit record is loaded to see which parts were unsent. It can contain earlier wording, which is not decoded.

| In the database | How it is counted |
|---|---|
| Text, photos, files, games and new polls | Message |
| Tapbacks and emoji or sticker reactions | Reaction |
| Votes and updates to a poll | Not counted |
| Name changes, people joining or leaving | Not counted |
| Failed, scheduled, empty and fully unsent messages, and failed reactions | Not counted |
| Partly unsent or edited messages | Message |
| A link preview within 5 seconds of the same person's message containing the link | Part of that message |
| A sticker placed on a message | Not counted |

- Changing a reaction and then removing the new one leaves no reaction.
- A group can be stored as two records. They are only joined when you ask, and messages in both count once.
- The same phone number in different formats is one person. Someone who uses both a phone number and an email appears as two people.
- People who have left are listed if they posted or reacted.

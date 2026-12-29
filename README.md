# ChatCadence

See who keeps the group chat alive.

ChatCadence counts the activity in a group chat: who posts, who starts conversations, who shows up every week and who hands out the reactions. It makes a report you can explore and an image you can share. It works with **iMessage** and **WhatsApp** on a Mac, and with **WhatsApp exports** on any computer or phone.

**[Try it with a WhatsApp chat](https://atarantino.github.io/chatcadence/)** or **[see the demo](https://atarantino.github.io/chatcadence/demo.html)**. There is nothing to install.

It runs on your computer. Your messages never leave it, and message text never appears in a report.

| Standings | Highlights |
|---|---|
| <img src="docs/images/standings.png" alt="A ranked table of ten made-up people with messages, active weeks, conversation starts, reactions and a score" width="400"> | <img src="docs/images/highlights.png" alt="Highlights for the same made-up league: conversation starter, most consistent and hype person" width="340"> |

*Everyone shown here is made up.*

## Set up

Reports from the apps on your Mac need this, and so does running your own copy of the WhatsApp page. First install [Node.js](https://nodejs.org) 24 or newer.

```sh
git clone https://github.com/atarantino/chatcadence.git
cd chatcadence
npm install
npm run build
```

To look around first, open `dist/demo.html` in a browser. It shows a made-up fantasy football league.

![The report page, with totals, highlights and the share image](docs/images/page.png)

## WhatsApp exports

1. On your phone, open the group and tap its name. Choose **Export chat**, then **Without media**. On Android it is in the menu, under **More**.
2. Send the file to your computer, or save it on your phone.
3. Open the [WhatsApp page](https://atarantino.github.io/chatcadence/) and choose the file.

The page reads the file in your browser and is blocked from using the network, so the chat is not uploaded. GitHub hosts the page and can see that you visited it. To use your own copy instead, open `dist/whatsapp.html`.

WhatsApp exports do not include reactions, or people who never posted. On a Mac, [reading the app](#reactions) gets both. Joins and other notices are recognised in English only.

## iMessage

This needs a Mac. macOS protects your messages, so first turn on Full Disk Access for the app you run this from, such as Terminal: **System Settings > Privacy & Security > Full Disk Access**. Quit and reopen the app. You can turn it off again when you are done.

```sh
node src/cli/main.ts chats
node src/cli/main.ts report --chat 12 --from 2026-09-08 --to 2026-11-30 --contacts --score --html report.html
open report.html
```

The first command lists your group chats and their numbers. The second makes a report for chat 12. Your messages are opened read-only.

| Option | What it does |
|---|---|
| `--contacts` | Looks up first names in your Mac's Contacts |
| `--name 3=Sam` | Names someone yourself |
| `--score` | Adds the score, and opens the report on the standings image |
| `--weights 35,30,20,10,5` | Changes what the score rewards |
| `--week-start tue` | Starts weeks on another day |

Run `node src/cli/main.ts --help` for the rest.

## WhatsApp for Mac

This includes reactions and silent members. Install [WhatsApp for Mac](https://www.whatsapp.com/download), link it to your phone and let it sync. Give access as for iMessage above, then add `--whatsapp` to the same commands:

```sh
node src/cli/main.ts chats --whatsapp
node src/cli/main.ts report --whatsapp --chat 5 --from 2026-09-08 --to 2026-11-30 --contacts --score --html report.html
```

WhatsApp's files are never changed. They are read from a private copy, which is deleted as soon as it is open. If the program is forced to stop at that moment, the next `--whatsapp` command deletes what was left.

- **Only what synced to this Mac is counted.** Open WhatsApp first and let it catch up. The report says when its newest message was sent, and when the history begins too late.
- **Your own reactions may be too low.** WhatsApp for Mac does not always keep them. Some have no sender recorded: these are left out unless you add `--include-inferred`, or tick the box on the page.
- **A WhatsApp update can break this.** If it does, please open an issue.

## Reactions

| Source | Reactions |
|---|---|
| iMessage on a Mac | Yes |
| WhatsApp for Mac | Yes, though some of your own may be missing |
| WhatsApp export, including the web page | No. WhatsApp leaves them out of the file |

There is no way to get WhatsApp reactions on a phone alone. To count them:

1. On a Mac, install [WhatsApp for Mac](https://www.whatsapp.com/download) and link it to your phone.
2. Open it and wait until the newest messages from your phone show up.
3. Follow [Set up](#set-up), then make a report with `--whatsapp`, as shown [above](#whatsapp-for-mac).

Your own reactions often have no sender recorded. Add `--include-inferred` to count them, or tick **Include inferred reactions** on the report page. Removed reactions are never counted, and reactions to your own messages do not count for anyone.

## The score

The score is off by default in your own reports. It is out of 100, and compares people within one chat and period:

| Messages | Active weeks | Conversation starts | Reactions given | Reactions received |
|---:|---:|---:|---:|---:|
| 35 | 30 | 20 | 10 | 5 |

You can change the weights, and changed weights always show beside the scores. It is meant for fun: it rewards volume, and does not measure friendship. [How counting works](docs/COUNTING.md) has every rule.

## Limitations

**What it can see**

- Only history on the device is counted. If Messages is set to delete old messages, or WhatsApp has not synced them to this Mac, they are missing. Very long WhatsApp exports can leave out the oldest messages.
- The Mac commands read group chats only, not one-to-one chats.
- WhatsApp exports have no reactions or silent members. WhatsApp for Mac may be missing some of your own reactions.

**Who is who**

- One person can appear as two, if they use both a phone number and an email in iMessage, or if WhatsApp has not linked their two ids.
- Two people saved under the same name are counted as one in a WhatsApp export.
- A chat log pasted into a WhatsApp chat can be counted as real messages in an export, and add people who are not in the group. Look through the names first.

**What the score means**

- Scores from different chats or periods cannot be compared. People who joined late are at a disadvantage.

**How far it has been tested**

- The counts were compared with real data for one iMessage group, one WhatsApp export and one WhatsApp for Mac group. Everything else is tested with made-up chats.
- The pages were tested in Chrome on a Mac, and the WhatsApp page with a real export in Safari on an iPhone. Android phones have not been tried.
- Neither Apple nor WhatsApp documents its database, so an update to either app can break this.

[How counting works](docs/COUNTING.md) has the details.

## Privacy

- The pages are blocked from using the network, so they cannot send anything.
- A saved report holds message times and any names you added, but no message text, phone numbers or emails. **Share the image, not the report file.**
- Names start hidden unless you ask for them, and unsaved phone numbers are never shown as names.
- Check with the group before you post an image.

## Development

```sh
npm run check   # types, build and tests
```

There are no runtime dependencies. Tests and examples use made-up chats only. Please never add real chat data to an issue or pull request. Report security and privacy problems [privately](SECURITY.md).

## License

[MIT](LICENSE). Logo icons are from Font Awesome Free: see [CREDITS.md](CREDITS.md).

ChatCadence is an independent project. It is not affiliated with or endorsed by Apple, WhatsApp or Meta.

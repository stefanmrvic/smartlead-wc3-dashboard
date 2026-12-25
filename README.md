<h1 align="center">Smartlead × Warcraft III dashboard</h1>

<p align="center"><b>Your cold-email clients as bases around the Frozen Throne.</b><br>
One base per client · one building per active campaign · live numbers on click.</p>

<p align="center"><img src="docs/overview.jpg" alt="Every client as a base around the glacier" width="900"></p>

> The screenshots use the built-in demo data (made-up clients and numbers).

## What you are looking at

| On the map | Means |
| --- | --- |
| **A platform with a flag** | One Smartlead client. The flag carries the company name. |
| **A building** | One *active* campaign, named after it. More campaigns, bigger platform. |
| **The hero** | The client's point of contact. |
| **Workers running to the gold mine** | One per campaign, carrying its emails. The envelope over the mine means mail is going out. |
| **An empty platform** | A client with nothing running right now. |

<p align="center"><img src="docs/base.jpg" alt="A client base with its campaigns and the numbers panel" width="900"></p>

Click any building to see that campaign's **positive replies, emails sent, leads contacted and bounce rate**. Click the flag, hall, mine or hero for the client's totals across all active campaigns.

<p align="center"><img src="docs/frozen-throne.jpg" alt="The Lich King frozen in front of the throne" width="900"></p>

In the middle, the Lich King waits frozen in a block of ice in front of the throne.

## Awakening the Lich King

The awakening is the celebration. The viewer tracks every client's KPI for the week or month, and **when all clients in view are on target, the Lich King is awakened automatically** (once per period).

- **Targets are yours to set.** The first time you open the viewer with your own account it lists your clients and asks for each one's target: leads emailed, emails sent or replies, per week or per month. Enter 0 to leave a client out. **KPI targets** in the top bar reopens it
- Nothing is judged, and nothing awakens, until the targets are saved
- The top-left box shows progress, for example *KPIs this week: 5 of 9 clients on target*
- A client on target gets a ★ on its flag; click the flag or hero to see its number against its target

**1. Every hero channels a beam into the ice.** Each client's hero turns to the throne, levels their weapon and fires a beam in their own colour.

<p align="center"><img src="docs/awaken-beams.jpg" alt="Every client's hero firing a coloured beam at the frozen Lich King" width="900"></p>

**2. The Lich King breaks free.** The ice shatters, he lifts Frostmourne above his head, and a beam of blue energy rises from the blade into the sky.

<p align="center"><img src="docs/awaken-lich-king.jpg" alt="The freed Lich King holding his sword up, a beam rising from it into the sky" width="900"></p>

There is also a manual **Awaken the Lich King** button in the top bar for testing; press it again to refreeze him. To see the automatic awakening with demo data, open the page with `?demo=hit`.

## Features

- **All clients / My clients** dropdown, top left
- The four largest clients take the map's own platforms beside the glacier; the rest are placed around them
- Platforms are cut into the original map, so its forests, walls and snow stay as they are
- Fog of war that lifts where the camera looks, original Warcraft III selection panel with portrait
- Weekly or monthly KPI tracking per client, with an automatic awakening when everyone is on target
- Rechecks Smartlead every five minutes and rebuilds when a campaign starts or stops
- The API key is read by the local server only and never reaches the browser

## Run it

You need **Node 18+** and your own installed copy of **Warcraft III** (classic, with The Frozen Throne). No game files are in this repository; the server reads them from your install.

```bash
npm install
```

```bash
WC3_DIR="/path/to/Warcraft III" npm start
```

Then open http://localhost:8791/?demo=1 for the demo data. The port can be changed with `PORT`.

### Use your own Smartlead account

Put your key in a `.env` file next to `server.mjs` (it is git-ignored), then open the page without `?demo=1`:

```
SMARTLEAD_API_KEY=your-key
```

Optionally copy `config.example.json` to `config.json` to set:

| Setting | What it does |
| --- | --- |
| `myClients` | Names shown under **My clients** (matched against company or account name) |
| `unattachedClients` | Clients whose campaigns are not attached to a Smartlead client account, recognised by how their campaign names start |
| `smartleadEnvFile` | Another `.env` file to read the key from |
| `kpi` | Written by the **KPI targets** screen; you don't need to edit it by hand |

## Controls

| Input | Action |
| --- | --- |
| Click | Select |
| Drag | Look around |
| Right-drag / WASD | Move |
| Wheel | Zoom |

## How the numbers are defined

- **Positive replies**: leads Smartlead has marked *interested*
- **Emails sent**: every email sent, follow-ups included
- **Leads contacted**: leads who received at least one email
- **Bounce rate**: bounces ÷ leads contacted

## Credits

Rendering by [mdx-m3-viewer](https://github.com/flowtsohg/mdx-m3-viewer). Warcraft III and all its art, models and maps are the property of Blizzard Entertainment; this is an unofficial fan project and ships none of them.

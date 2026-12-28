# API Widget

The API widget turns any JSON HTTP endpoint into a live tile on your dashboard. Point it at a service's API, tell it which values to show, and it keeps them refreshed — no plugin per service, no code.

![API Widget](../assets/w-api.png)

## Description

Most self-hosted apps expose a JSON API. The API widget fetches one and renders selected fields as **figures**, as a **list**, or as a list with figures above it, and can chart its first figure over **30 days**. The request runs **on the Lastboard server**, not in your browser — so it can reach services on private IPs and accept self-signed certificates, which a browser can't do because of CORS and network isolation.

Typical uses: Paperless document counts, Immich photo/video totals, Sonarr/Radarr queue size, a Home Assistant sensor reading, a Forgejo repo list, and anything else with a JSON endpoint.

## What It Shows at Each Size

| Size | What it shows |
| :--- | :--- |
| **One row** | The figures. If there is no room for all of them side by side, they become a row each. A list with no figures shows its rows |
| **Two rows** | The figures, then the list, or the [chart](#the-chart) when there is no list, and the foot |
| **Four columns by three rows, or more** | The same, with the chart and the list side by side when it has both |

Figures that do not fit across the widget move down to rows of their own. In a widget too small for both, the chart takes their place.

**The foot** has a dot, when the widget was last read, and **Open**, which leads to the service in a new tab: to the server of its address, without its path or its query. The dot is green while the service answers and amber after a reading that failed.

## Setting It Up

Add an API widget and fill in the request: an address, the key if the service asks for one, and the values to show. For common services the [recipes](#recipes) below give each of these ready to copy.

![API widget configuration](../assets/w-api-conf.png)

| Field | Description |
| :--- | :--- |
| **Endpoint URL** | The full endpoint, including path and any query string. `http://` or `https://`. |
| **API Key** *(optional)* | The service's key or token, stored apart from the widget. It is sent only where you write `{{key}}` — see [The key](#the-key). Shown as dots once saved and never shown again: type a new one to replace it, or empty the box to remove it. |
| **Method** | `GET` (default) or `POST`. |
| **View** | `Metrics` (figures) or `List`. See [Display Modes](#display-modes). |
| **Headers** | Custom request headers: a **name** and, beside it, a **value** (three rows; leave a name empty to skip it). A value that names the key, such as `Bearer {{key}}`, holds no secret and stays readable. Any other value is a secret: shown as dots once saved, never shown again; type a new one to replace it, or empty the box to remove it. |
| **List array** *(optional)* | For a list: the path to the array in the response that holds its rows. See [Display Modes](#display-modes). |
| **Figures above the list** *(optional)* | For a list: values to show above it, written like the fields but read from the **whole response** |
| **Fields** | The values to show, **one per line** — see [Field Mappings](#field-mappings). |
| **Title** | A name shown on the tile's top border, as on every widget. Empty means no name. |
| **Refresh** | How often to re-fetch: 30s, 1m, 5m or 10m. |

### The key

Write one of these in the address or in a header value, where the service expects the credential:

| Written | What is sent | For |
| :--- | :--- | :--- |
| `{{key}}` | The key as typed | Most headers, e.g. `X-Api-Key` = `{{key}}` |
| `{{key\|url}}` | The key, encoded for an address | `…?apikey={{key\|url}}` |
| `{{key\|base64}}` | The key in Base64 | `Authorization` = `Basic {{key\|base64}}`, with `user:password` as the key |

> Services that authenticate with a login session rather than a token or API key (for example Deluge or UniFi) can only be read if their API also accepts a header or a key in the address. qBittorrent does in the versions that have an API key (`Authorization` = `Bearer {{key}}`), and has a [widget of its own](../services/qbittorrent.md) that works with a password too.

> **List mode needs a nested array.** The **List array** field takes a path to an array *inside* the response object, so an endpoint that answers with a **top-level array** (Portainer's `/api/endpoints`, for example) can't be shown as a list — there is no path to point at. If the API offers an alternative endpoint that wraps its array in an object, use that one; otherwise the endpoint only works in metric mode with indexed paths such as `[0].name`.

### Changing the address

A saved key or header value is only sent to the server it was typed for. If the address changes to another server or port, saving asks you to type it again (or empty the box); another path on the same server, or moving from `http` to `https` on port 443 of the same host, keeps it. This is checked when the request is made too, so a widget whose secret belongs to another server says so instead of sending it.

## Display Modes

### Metric mode (default)

Each mapping becomes a figure with a caption. Great for counts and totals. They sit side by side while there is room, as many as the widget's width allows, and the rest are rows below.

### List mode

Set an **array path** — the location of a JSON array in the response (e.g. `data`, `response.results`). The widget renders one **row per array item**, and each mapping becomes a **column** within the row. The first column is emphasized as the primary label. Up to **50 rows** are shown, scrolling if needed; choose fewer under [What to show](#what-to-show).

A list can have **figures above it**: the total of a queue, its speed, what is left. They are read from the whole response, not from each row.

## What to Show

The **What to show** tab of the widget's settings has a box for each part. Everything is on until you turn it off, except the chart:

| Option | Description |
| :--- | :--- |
| Figures | The figures at the top. A widget with nothing else to show keeps them |
| Chart over time | The line of the first figure. **Off by default**, see below |
| List of items | The rows |
| Rows per list | 5, 10, 20 or 50 |
| Show the footer | Turn it off to give its room to the rest. A reading that failed is still said |
| Time of the last reading | When it was last read, in the foot. A reading that failed is always said |
| Link to the service | **Open**, in the foot |

Only what the widget can have is offered: a widget of figures has no list options.

### The chart

Turn on **Chart over time** and the widget draws its **first figure** over the last 30 days. Point at it, or move along it with the arrow keys, to read each value and its time.

- **The server keeps one point an hour**, also with no board open. The line begins with the second point, so a new chart takes up to an hour to appear.
- **Nothing is kept until you turn it on**, and points older than 30 days are deleted.
- An hour in which the service did not answer is a gap in the line. So is a value that is not a number.
- Changing the address, or which figure is first, starts a new line: the old values do not follow from the new ones.
- The points are removed with the widget, and a [backup](../using/import-export.md#what-a-backup-leaves-out) does not carry them.

## Field Mappings

The **Fields** box holds one mapping per line, in the form:

```
Label = path | format
```

- **Label** — the caption shown under a metric, or the column heading in a list. In list mode the label can be left empty (write `= path`).
- **Path** — where the value lives in the JSON, using dot and bracket notation:
  - `num_dns_queries` — a top-level field
  - `queue.speed` — a nested field
  - `response.data.stream_count` — deeper nesting
  - `results[0].title` — the first element of an array

  In **metric mode** the path is read from the whole response. In **list mode** it is read from **each array item**, relative to that item.
- **`| format`** *(optional)* — how the raw value is displayed:

| Format | Effect | Example |
| :--- | :--- | :--- |
| *(omit)* | Shown as-is | `online` |
| `\| number` | Thousands separators | `1,240,533` |
| `\| bytes` | Human-readable size | `4.2 GB` |
| `\| percent` | Rounded percentage | `73%` |

Example:

```
Queries = num_dns_queries | number
Blocked = num_blocked_filtering | number
```

A missing value renders as `—`.

## Recipes

Change the address to your service's, put your credential in **API Key**, and copy the rest.

> **Some services have a widget of their own.** AdGuard Home, Home Assistant, Immich, Jellyfin, MySpeed, Pi-hole, Proxmox Backup Server, qBittorrent, Radarr and Sonarr are added as a [Service widget](service.md), which reads more of them and can control them from the board. Proxmox VE has the [Proxmox widget](proxmox.md) and [its page](../proxmox/overview.md).

### Bazarr

Key: the API key. The figures are the items missing subtitles.

```
URL      http://10.0.0.16:6767/api/badges
Header   X-API-KEY = {{key}}
Fields   Episodes = episodes | number
         Movies = movies | number
```

### Forgejo / Gitea

Key: an access token.

```
URL      http://10.0.0.11:3000/api/v1/repos/search?limit=30&sort=updated&order=desc
Header   Authorization = token {{key}}
Array    data
Fields   = full_name
         = stars_count | number
```

Set **View** to `List`.

### Home Assistant

The [Service widget](service.md) reads the whole house, with names, rooms and charts: see [Home Assistant](../services/home-assistant.md). For the state of one entity alone:

Key: a long-lived access token, created in your profile. The last part of the address is the entity ID, found under *Developer tools → States*.

```
URL      http://10.0.0.4:8123/api/states/sensor.living_room_temperature
Header   Authorization = Bearer {{key}}
Fields   State = state
```

### Immich

The [Service widget](service.md) reads much more of it, and shows the photos: see [Immich](../services/immich.md). For the totals alone:

Key: an API key with the `asset.statistics` permission.

```
URL      http://10.0.0.6:2283/api/assets/statistics
Header   x-api-key = {{key}}
Fields   Photos = images | number
         Videos = videos | number
```

### Jellyfin

The [Service widget](service.md) reads much more of it: see [Jellyfin](../services/jellyfin.md). For the totals alone:

Jellyfin 12 no longer accepts the `X-Emby-Token` header this recipe used to have. If your widget stopped working after updating it, change the header to this one.

Key: an API key.

```
URL      http://10.0.0.7:8096/Items/Counts
Header   Authorization = MediaBrowser Token="{{key}}"
Fields   Movies = MovieCount | number
         Series = SeriesCount | number
```

### Nextcloud

Key: `user:password`, the ones you sign in with.

```
URL      http://10.0.0.13/ocs/v2.php/apps/serverinfo/api/v1/info?format=json
Header   Authorization = Basic {{key|base64}}
Header   OCS-APIRequest = true
Fields   Files = ocs.data.nextcloud.storage.num_files | number
         Free space = ocs.data.nextcloud.system.freespace | bytes
```

### Overseerr / Jellyseerr

Key: the API key.

```
URL      http://10.0.0.15:5055/api/v1/request/count
Header   X-Api-Key = {{key}}
Fields   Pending = pending | number
         Total = total | number
```

### Paperless-ngx

Key: an API token.

```
URL      http://10.0.0.5:8000/api/statistics/
Header   Authorization = Token {{key}}
Fields   Documents = documents_total | number
         Inbox = documents_inbox | number
```

### Prowlarr

Key: the API key.

```
URL      http://10.0.0.17:9696/api/v1/indexerstats
Header   X-Api-Key = {{key}}
Array    indexers
Fields   = indexerName
         = numberOfQueries | number
```

Set **View** to `List`.

### Radarr

Key: the API key.

```
URL      http://10.0.0.8:7878/api/v3/queue?pageSize=1
Header   X-Api-Key = {{key}}
Fields   Queue = totalRecords | number
```

It counts the failed downloads too. The [Service widget](../services/sonarr-and-radarr.md) reads the queue itself, what comes out and what is missing.

### SABnzbd

Key: the API key.

```
URL      http://10.0.0.9:8080/api?mode=queue&output=json&apikey={{key|url}}
Fields   Queue = queue.noofslots_total | number
         Speed = queue.speed
```

### Sonarr

Key: the API key.

```
URL      http://10.0.0.8:8989/api/v3/queue?pageSize=1
Header   X-Api-Key = {{key}}
Fields   Queue = totalRecords | number
```

A whole season counts as many times as it has episodes, and the failed downloads count too. The [Service widget](../services/sonarr-and-radarr.md) reads the queue itself, what comes out and what is missing.

### Speedtest Tracker

Key: an API token.

```
URL      http://10.0.0.12:8080/api/v1/results/latest
Header   Authorization = Bearer {{key}}
Fields   Download = data.download | bytes
         Upload = data.upload | bytes
```

### Tautulli

Key: the API key.

```
URL      http://10.0.0.10:8181/api/v2?apikey={{key|url}}&cmd=get_activity
Fields   Streams = response.data.stream_count | number
```

### Uptime Kuma

Key: none, status pages are public. The last part of the address is that of your status page.

```
URL      http://10.0.0.14:3001/api/status-page/default
Array    publicGroupList[0].monitorList
Fields   = name
```

Set **View** to `List`.

### Widgets made with a preset

Earlier versions offered ready-made settings for these services. Widgets made with them keep working and keep their key: their settings now show the request they make, and every part of it can be changed. One made with the AdGuard Home preset also offers to become a Service widget: see [Coming from the API widget](service.md#coming-from-the-api-widget).

## How the Fetch Works

- **Server-side.** Lastboard's backend makes the request, so the target can be a **private IP** (`10.x`, `192.168.x`, `.local`) unreachable from your browser.
- **Self-signed certificates are accepted.** Internal HTTPS services with their own certificate work without extra setup.
- **Limits.** Each request times out after **8 seconds** and reads at most **512 KiB** of the response. Keep endpoints lightweight (many APIs accept a `limit` or `pageSize` query parameter).
- **One lost reading is not an outage.** If a reading fails, the widget keeps the last one on screen with an amber dot. If the next fails too, it says why: the service does not answer and since when, it rejected the credential, or the code it answered with (`HTTP 404`). It tries again at every refresh.

> **Security note:** Reaching private IPs and skipping TLS verification are intentional for a self-hosted, single-tenant instance. Any credential you enter — the key, or a header's secret value — is kept on the Lastboard server apart from the widget's configuration, so the board your browser loads never contains it. The server adds it to the request, which is sent only to the URL you configured: if that address answers with a redirect to a different server, the request stops there and the widget shows the redirect's status code instead of following it, so the key never reaches the other server. A redirect on the same server — a missing slash, or plain `http` moving to its own `https` — is still followed. A dashboard export leaves credentials out; a full [backup](../using/import-export.md) carries them, so give it a password if it will leave your server.

## Troubleshooting

| Symptom | Likely cause |
| :--- | :--- |
| **Not responding** | Wrong host or port, or the service is down. Confirm the URL works with `curl` from the Lastboard host. |
| **Credentials rejected** | The service answered `401` or `403`: the credential is missing, wrong, or may not read that endpoint. |
| **`HTTP` and a number** | The service answered, but with that code. `404` is usually a wrong path; `301` or `302`, a redirect to another server. |
| **All values show `—`** | The **path** doesn't match the JSON. Check the real response shape and adjust the path. |
| **Empty list** | The **array path** doesn't point at an array, or the array is empty. |
| **A list is impossible to configure** | The response is a **top-level array** rather than an object, so there is no path to give the **List array** field. See the note in [Setting It Up](#setting-it-up). |
| **A number looks wrong** | The field isn't numeric — remove the **Number/Bytes/Percent** format, or pick the correct one. |

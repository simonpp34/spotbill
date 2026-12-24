# SpotBill

The MikroTik is a switch for every device. A device gets no internet until its owner pays with M-Pesa, enters a voucher, or signs in with a username and password. Customers with their own router can sign in with PPPoE. It is switched off again when the time ends or when you press Disconnect.

| Part | Where it runs | Folder |
|---|---|---|
| Admin website and customer page | GitHub Pages | `site/` |
| Billing server (M-Pesa, vouchers, usage) | Cloudflare Workers, free plan | `worker/`, `schema.sql` |
| Switch, speed limits, customer page copy | Your MikroTik | installed by one command |

GitHub Pages can only show pages. It cannot keep M-Pesa keys secret or receive M-Pesa's payment answer, so the billing server is separate. The router calls the server every 10 seconds, so it needs no public IP address.

## Try it on your computer

`node dev.mjs`, then open http://localhost:8787 (admin, username `admin`, password `demo-password`), http://localhost:8787/members/ (a member, username `juma-net`, password `demo-member`) and http://localhost:8788 (customer). The router and M-Pesa are pretend. No money moves. Needs Node 24 or newer. `npm test` runs the tests.

## Set it up

Install [Node.js](https://nodejs.org) 24 or newer and [Git](https://git-scm.com) first. Run the commands below in a terminal opened in this folder.

You need a GitHub account, a free Cloudflare account, and a Safaricom Daraja account.

1. **Database.** In this folder run `npx wrangler login`, then `npx wrangler d1 create spotbill`. Copy the `database_id` it prints into `wrangler.toml`.
2. **Site address.** `SITE` in `wrangler.toml` must be `https://YOUR-GITHUB-NAME.github.io/REPOSITORY-NAME`. Change it if you copied this project or renamed the repository.
3. **Server.** Run these one at a time. The last one asks for your admin password (10 characters or more).
   - `npx wrangler d1 execute spotbill --remote --file schema.sql`
   - `npx wrangler deploy`
   - `npx wrangler secret put ADMIN_PASSWORD`
4. **Website.** Put the `workers.dev` address that step 3 printed into `site/config.js`. Push this folder to a GitHub repository on the `main` branch. In the repository open Settings, Pages, and set Source to **GitHub Actions**. If the first run failed before you did this, run it again from the Actions tab. The repository holds no passwords or keys, so it can be public.
5. **M-Pesa.** Sign in on the admin website with the username `admin` and your admin password. Open Settings. Enter your Paybill or Till, consumer key, consumer secret and passkey. Start in Testing mode. Switch to Live after Safaricom approves your app ("Go live" on developer.safaricom.co.ke).
6. **MikroTik.** On the admin website open MikroTik, add it, and paste the command it shows into the router's terminal.

Then set your own prices, hours and daily caps under Packages. The starting values are examples. The customer page does not mention the daily cap.

## Other admins

There are two websites. The admin website is `https://YOUR-GITHUB-NAME.github.io/REPOSITORY-NAME/` and only accepts the username `admin`. Its Members page adds and removes people who use SpotBill on their own MikroTik. Members sign in at the same address with `members/` at the end. Each member has their own routers, packages, vouchers, customers, payments and M-Pesa details. A new member starts with a copy of the main admin's packages.

- **Removing a member** signs them out and stops their sales. Customers who already paid stay online until their time ends. Nothing is deleted, and **Add back** undoes it.
- **Everyone shares one server.** The free plan's limits (see below) count all members together.
- **Members' devices and money are private.** The main admin sees them only after the member presses **Invite main admin** under Settings, can never change them, and loses access when the member presses **Stop sharing**. Members who invited the main admin appear under **Invited** at the side of the admin website. Your own routers, customers and settings are under **My WiFi**.
- **Members still trust you with their data.** Their M-Pesa keys and customer list are in your Cloudflare database, which you can open directly in your Cloudflare account.
- **Upgrading a database made before this existed:** run `npx wrangler d1 execute spotbill --remote --file upgrade-admins.sql` once, then the same with `schema.sql`, then `npx wrangler deploy`.

## What to know

- **Hotspot mode:** every phone sees the payment page and pays for itself. WiFi routers plugged into the MikroTik must be in Access Point (AP, bridge) mode, or have DHCP off and the cable in a LAN port. In normal router mode a WiFi router hides its phones from the MikroTik, so SpotBill gives those phones no internet at all instead of letting one payment open it for everyone. For the same reason a customer cannot share their package from their phone. A skilled person can get around this with special router settings.

- **Routers:** any MikroTik with RouterOS 6.45 or newer, or 7. Switches that run SwOS cannot do this. RouterOS licence level 4 allows 200 hotspot users at once, level 5 allows 500.
- **What the installer changes:** it saves a backup called `before-spotbill`, sets up the hotspot and a PPPoE server on the interface you name, turns FastTrack off (FastTrack skips speed limits, so the router's CPU works harder), and blocks IPv6 for customers (the hotspot cannot see IPv6). The remove command undoes this but keeps the backup file, which you can delete under Files in Winbox. One exception: if the interface already had a hotspot, that hotspot goes back to the `default` profile, so choose its old profile again.
- **PPPoE:** create the customer on the PPPoE page. Their router must reach the customer interface by cable or a bridged WiFi link, and use PPPoE with that username and password. Packages, daily caps and Disconnect work the same. There is no M-Pesa page on PPPoE: when the time ends the connection stops, and you press Renew after they pay you. Traffic in the last seconds before a customer's router redials is not counted. PPPoE passwords are kept readable in the database and on the router, because the router needs them to check the login.
- **Paying again before the time ends:** the same package bought again by M-Pesa adds time. Any other package, voucher or username starts at once, and the old time keeps running down. The customer page says so before they pay.
- **Installed before PPPoE or Hotspot mode was added?** Run the install command again.
- **A customer's own router** must use PPPoE. Everyone behind it then shares one package and one daily cap.
- **Locked out?** Open Winbox, go to the Neighbors tab and connect by the router's MAC address, not its IP address.
- **A customer who paid is asked to pay again:** phones can change their WiFi address by themselves. The customer enters the code from the M-Pesa SMS under Voucher. If that fails, read them the "Move code" next to their number on the Devices page.
- **Replacing a router:** keep its entry on the website and run the same install command on the new one. Customers keep their time.
- **RouterOS older than 7.5:** the installer has to open the billing server's shared Cloudflare addresses, so skilled non-payers may reach some other sites. Update the router if you can.
- **Timing:** changes reach the router within about 10 seconds. A device can go slightly over its cap in that time.
- **If the billing server or your internet is down,** connected devices stay connected and nobody new can join.
- **Free plan limits, all members together:** about 8 MikroTiks, and about 150 customers with time left at once. More needs Cloudflare's paid plan. If the daily quota runs out, then until 3 am Kenyan time nobody new can join, someone who just paid may have to wait, expired customers stay online, and you and your members cannot sign in.
- **MAC copying:** a skilled person can copy a paying device's address. Every MAC-based hotspot has this weakness.
- **Customer page says "Cannot reach the payment server":** check that the router's DNS works. If it does, run `/ip hotspot walled-garden ip add action=accept dst-host=YOUR-WORKER.workers.dev comment=spotbill-extra`. This also lets non-payers reach other sites on the same Cloudflare addresses, so use it only if needed.
- **After changing the customer page** on GitHub, run the install command again to copy it to the router.

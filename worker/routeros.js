// RouterOS scripts, written to run on both version 6.45+ and version 7.

// Small pages the hotspot needs besides login.html and status.html. $(...) is filled in by the router.
const go = v => `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=$(${v})"><meta http-equiv="expires" content="-1"></head><body><a href="$(${v})">Continue</a></body></html>`;
export const REDIRECT_PAGES = {
  'rlogin.html': go('link-redirect'), 'redirect.html': go('link-redirect'),
  'alogin.html': go('link-status'), 'logout.html': go('link-login'),
  'error.html': '<!doctype html><html><body><p>$(error)</p><p><a href="$(link-login)">Try again</a></p></body></html>'
};

// Turns a script into a quoted RouterOS string, the way /export writes one.
const quote = s => '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\$/g, '\\$').replace(/\n/g, '\\r\\n') + '"';

// Runs when a session ends. The note sits in memory (address lists with a timeout are not written to flash) until the next report.
const LOGOUT = ':do { /ip firewall address-list add list=spotbill-out address=$address timeout=1h comment=($"mac-address" . "," . $"bytes-in" . "," . $"bytes-out") } on-error={}';

// Runs on the router every 10 seconds: report who is connected, then do what the server answers.
// The answer is data (L = log in, K = kick), never code, so a tampered answer cannot take over the router.
const syncScript = url => `:global sbBusy
:local sbNow [/system resource get uptime]
:if ([:typeof $sbBusy] != "time") do={ :set sbBusy 0s }
:if (($sbBusy = 0s) or (($sbNow - $sbBusy) > 60s) or ($sbNow < $sbBusy)) do={
  :set sbBusy $sbNow
  :do {
    :local sbData ("V," . [/system resource get version] . "," . [/system resource get board-name] . "\\n")
    :local sbGone [/ip firewall address-list find where list="spotbill-out"]
    :foreach i in=$sbGone do={ :do { :set sbData ($sbData . "G," . [/ip firewall address-list get $i comment] . "\\n") } on-error={} }
    :foreach i in=[/ip hotspot active find] do={
      :do { :set sbData ($sbData . "A," . [/ip hotspot active get $i mac-address] . "," . [/ip hotspot active get $i address] . "," . [/ip hotspot active get $i user] . "," . [/ip hotspot active get $i bytes-in] . "," . [/ip hotspot active get $i bytes-out] . "\\n") } on-error={}
    }
    :foreach i in=[/ip hotspot host find where !authorized !bypassed] do={
      :do { :set sbData ($sbData . "H," . [/ip hotspot host get $i mac-address] . "," . [/ip hotspot host get $i address] . "\\n") } on-error={}
    }
    :local sbRest ([/tool fetch url="${url}" http-method=post http-data=$sbData check-certificate=$sbCert output=user as-value]->"data")
    :do { /ip firewall address-list remove $sbGone } on-error={}
    :while ([:len $sbRest] > 0) do={
      :local sbEnd [:find $sbRest "\\n"]
      :if ([:typeof $sbEnd] != "num") do={ :set sbEnd [:len $sbRest] }
      :local sbLine [:toarray [:pick $sbRest 0 $sbEnd]]
      :set sbRest [:pick $sbRest ($sbEnd + 1) [:len $sbRest]]
      :local sbDo [:tostr [:pick $sbLine 0]]
      :local sbMac [:tostr [:pick $sbLine 1]]
      :local sbOld [/ip hotspot active find where mac-address=$sbMac]
      :do {
        :if ([:len $sbOld] > 0) do={
          /ip hotspot active remove $sbOld
          :delay 300ms
        }
        :if ($sbDo = "L") do={
          :local sbIp [:tostr [:pick $sbLine 2]]
          :local sbRate [:tostr [:pick $sbLine 3]]
          :local sbUser ("sb-" . $sbRate)
          :if ([:len [/ip hotspot user profile find where name=$sbUser]] = 0) do={
            /ip hotspot user profile add name=$sbUser rate-limit=($sbRate . "/" . $sbRate) shared-users=unlimited add-mac-cookie=no on-logout=${quote(LOGOUT)}
          }
          :if ([:len [/ip hotspot user find where name=$sbUser]] = 0) do={
            /ip hotspot user add name=$sbUser password=$sbPass profile=$sbUser
          }
          /ip hotspot active login user=$sbUser password=$sbPass mac-address=$sbMac ip=$sbIp
        }
      } on-error={ :log warning ("spotbill: could not update " . $sbMac) }
    }
  } on-error={ :log warning "spotbill: billing server not reachable, trying again" }
  :set sbBusy 0s
}
`;

const REMOVE = `:do { /system scheduler remove [find where name="spotbill-timer"] } on-error={}
:do { /system script remove [find where name="spotbill"] } on-error={}
:foreach i in=[/ip hotspot active find where user~"^sb-"] do={ :do { /ip hotspot active remove $i } on-error={} }
:do { /ip hotspot user remove [find where name~"^sb-"] } on-error={}
:do { /ip hotspot user profile remove [find where name~"^sb-"] } on-error={}
:do { /ip hotspot walled-garden remove [find where comment="spotbill"] } on-error={}
:do { /ip hotspot walled-garden ip remove [find where comment="spotbill"] } on-error={}
:do { /ip firewall address-list remove [find where list="spotbill-out"] } on-error={}
:do { /ip hotspot ip-binding remove [find where comment="spotbill"] } on-error={}
:do { [[:parse "/ipv6 firewall filter remove [find where comment=\\"spotbill\\"]"]] } on-error={}
`;

export function installScript(r, origin, pass) {
  const host = new URL(origin).hostname, base = `${origin}/r/${r.token}`;
  const policy = 'ftp,read,write,policy,test';
  return `# SpotBill installer for: ${r.name}
# Safe to run again. A backup called before-spotbill is saved first.
:local sbIf "${r.iface}"
:if ([:len [/interface find where name=$sbIf]] = 0) do={ :error "SpotBill: this router has no interface with that name. Fix it on the admin website." }
:if ([:len [/interface bridge port find where interface=$sbIf]] > 0) do={ :error "SpotBill: that port belongs to a bridge. Use the bridge name instead." }
:if ([:len [/file find where name="before-spotbill.backup"]] = 0) do={ /system backup save name=before-spotbill dont-encrypt=yes }

# Check the server's certificate when this RouterOS version has the public root certificates
:do { [[:parse "/certificate settings set builtin-trust-anchors=trusted"]] } on-error={}
:local sbCert "yes"
:do { /tool fetch url="${base}/error.html" check-certificate=yes output=none } on-error={ :set sbCert "no" }
:if ($sbCert = "no") do={ :log warning "spotbill: server certificate is not checked, update RouterOS to 7.19 or newer" }

# Customer pages, before anything changes: if a download fails, the router keeps working as it did
:local sbDir "spotbill"
:if ([:len [/file find where name="flash"]] > 0) do={ :set sbDir "flash/spotbill" }
:foreach f in={${['login.html', 'status.html', ...Object.keys(REDIRECT_PAGES)].map(f => `"${f}"`).join(';')}} do={
  :do { /tool fetch url=("${base}/" . $f) dst-path=($sbDir . "/" . $f) check-certificate=$sbCert } on-error={ :error "SpotBill: could not download the customer page. Nothing was changed. Check the internet and the SITE address, then try again." }
}

# Address, DHCP and NAT, only when the interface has no address yet
:if ([:len [/ip address find where interface=$sbIf]] = 0) do={
  /ip address add address=10.5.50.1/24 interface=$sbIf comment=spotbill
  /ip pool add name=spotbill ranges=10.5.50.10-10.5.50.254
  /ip dhcp-server add name=spotbill interface=$sbIf address-pool=spotbill lease-time=1h disabled=no
  /ip dhcp-server network add address=10.5.50.0/24 gateway=10.5.50.1 dns-server=8.8.8.8,1.1.1.1 comment=spotbill
  /ip firewall nat add chain=srcnat src-address=10.5.50.0/24 action=masquerade comment=spotbill
}

# Remove what an earlier install left
${REMOVE}
# Hotspot. Your own computer is let through before it starts.
${r.admin_mac ? `/ip hotspot ip-binding add mac-address=${r.admin_mac} type=bypassed comment=spotbill\n` : ''}:if ([:len [/ip hotspot profile find where name="spotbill"]] = 0) do={ /ip hotspot profile add name=spotbill }
/ip hotspot profile set [find where name="spotbill"] html-directory=$sbDir login-by=http-chap,http-pap use-radius=no
:if ([:len [/ip hotspot find where interface=$sbIf]] = 0) do={
  /ip hotspot add name=spotbill interface=$sbIf profile=spotbill address-pool=none disabled=no
} else={
  /ip hotspot set [find where interface=$sbIf] profile=spotbill disabled=no
}
/ip hotspot walled-garden add dst-host="${host}" action=allow comment=spotbill
# Before 7.5 the line above does not work for HTTPS, so the server's address is opened instead
:if ([/system resource get version]~"^(6|7[.][0-4][^0-9])") do={
  /ip hotspot walled-garden ip add dst-host="${host}" action=accept comment=spotbill
  :log warning "spotbill: update RouterOS to 7.5 or newer, or non-payers can reach other sites that share the server's addresses"
}
# FastTrack skips speed limits, and the hotspot does not see IPv6, so both would give free or unlimited internet
# (!disabled, not disabled=no: RouterOS leaves the field out of enabled rules, so disabled=no finds nothing)
:foreach i in=[/ip firewall filter find where action=fasttrack-connection !dynamic !disabled] do={ /ip firewall filter set $i disabled=yes comment=("spotbill-off " . [/ip firewall filter get $i comment]) }
:if ([:len [/ip firewall filter find where action=fasttrack-connection !dynamic !disabled]] > 0) do={ :log error "spotbill: FastTrack is still on, speed limits will not work"; :put "WARNING: FastTrack is still on. Speed limits will not work until you disable it under IP, Firewall." }
:do { [[:parse "/ipv6 firewall filter add chain=forward in-interface=\\"${r.iface}\\" action=drop comment=spotbill place-before=0"]] } on-error={
  :do { [[:parse "/ipv6 firewall filter add chain=forward in-interface=\\"${r.iface}\\" action=drop comment=spotbill"]] } on-error={}
}

# Talk to the billing server every 10 seconds
/system script add name=spotbill policy=${policy} source=(":local sbCert \\"$sbCert\\"\\r\\n:local sbPass \\"${pass}\\"\\r\\n" . ${quote(syncScript(base + '/sync'))})
/system scheduler add name=spotbill-timer interval=10s start-time=startup policy=${policy} on-event="/system script run spotbill"
:log info "spotbill: installed"
:put "SpotBill is installed. This router shows as online on the admin website within 20 seconds."
`;
}

export const uninstallScript = r => `# SpotBill remover for: ${r.name}
${REMOVE}:do { /ip hotspot remove [find where name="spotbill"] } on-error={}
:do { /ip hotspot set [find where profile="spotbill"] profile=default } on-error={}
:do { /ip hotspot profile remove [find where name="spotbill"] } on-error={}
:do { /ip dhcp-server remove [find where name="spotbill"] } on-error={}
:do { /ip dhcp-server network remove [find where comment="spotbill"] } on-error={}
:do { /ip pool remove [find where name="spotbill"] } on-error={}
:do { /ip address remove [find where comment="spotbill"] } on-error={}
:do { /ip firewall nat remove [find where comment="spotbill"] } on-error={}
:foreach i in=[/ip firewall filter find where comment~"^spotbill-off "] do={ /ip firewall filter set $i disabled=no comment=[:pick [/ip firewall filter get $i comment] 13 200] }
:foreach d in={"spotbill";"flash/spotbill"} do={
  :do { /file remove [find where name~("^" . $d . "/")] } on-error={}
  :do { /file remove [find where name=$d] } on-error={}
}
:put "SpotBill is removed and FastTrack is back on."
`;

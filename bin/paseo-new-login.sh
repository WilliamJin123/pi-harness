#!/bin/zsh
# macOS: gives Paseo's daemon a fresh start after a logout. The daemon outlives the logout, but macOS then
# keeps it from the Keychain, so Claude's login and usage are gone in Paseo until the daemon starts again.
#
#   paseo-new-login.sh            restart the daemon if it is from an earlier login, else do nothing
#   paseo-new-login.sh install    run that at each login
#   paseo-new-login.sh remove     stop doing so
set -u
label=dev.williamjin.paseo-new-login
plist=~/Library/LaunchAgents/$label.plist
log=~/Library/Logs/paseo-new-login.log
copy=~/.local/share/pi-harness/paseo-new-login.sh # a login job may not read ~/Documents
home=${PASEO_HOME:-$HOME/.paseo}

started() { # when a process started, in seconds
	local at=$(LC_ALL=C ps -o lstart= -p "$1" 2>/dev/null)
	[[ -n $at ]] && LC_ALL=C date -j -f "%a %b %d %T %Y" "${at%"${at##*[! ]}"}" +%s
}
say() { print -r -- "$(date '+%F %T') $*"; }

case ${1:-} in
install)
	mkdir -p ${copy:h} && cp ${0:A} $copy || exit 1
	cat > $plist <<-END
	<?xml version="1.0" encoding="UTF-8"?>
	<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
	<plist version="1.0"><dict>
		<key>Label</key><string>$label</string>
		<key>ProgramArguments</key><array><string>/bin/zsh</string><string>-li</string><string>$copy</string></array>
		<key>RunAtLoad</key><true/>
		<key>AbandonProcessGroup</key><true/>
		<key>LimitLoadToSessionType</key><string>Aqua</string>
		<key>StandardOutPath</key><string>$log</string>
		<key>StandardErrorPath</key><string>$log</string>
	</dict></plist>
	END
	launchctl bootout gui/$UID/$label 2>/dev/null
	launchctl bootstrap gui/$UID $plist && say "installed, log in $log"
	exit ;;
remove)
	launchctl bootout gui/$UID/$label 2>/dev/null
	rm -f $plist $copy
	exit ;;
esac

pid=$(plutil -extract pid raw -o - $home/paseo.pid 2>/dev/null) || { say "Paseo is not running"; exit 0; }
# loginwindow starts again at each logout, so an older daemon belongs to a login that ended.
login=${PASEO_LOGIN_AT:-$(started "$(pgrep -x -u $UID loginwindow | head -1)")}
daemon=$(started $pid)
[[ -n $daemon ]] || { say "Paseo is not running"; exit 0; }
[[ -n $login ]] || { say "no loginwindow found, left Paseo alone"; exit 1; }
(( daemon >= login )) && { say "Paseo is from this login, left alone"; exit 0; }

say "Paseo ($pid) is from an earlier login, restarting it"
cd ~
paseo daemon stop --home $home --force && paseo daemon start --home $home --timeout 120
code=$?
say "$( (( code )) && print "failed, exit $code" || print "done")"
exit $code

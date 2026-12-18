#!/bin/bash
# Start/restart the local app server for the UI run (eland_e2e, port 3847).
PIDFILE=/home/user/e2e-scripts/server.pid
if [ -f $PIDFILE ]; then kill $(cat $PIDFILE) 2>/dev/null; sleep 2; fi
pkill -f "/home/user/wt-ui/node_modules/.bin/tsx server.ts" 2>/dev/null; sleep 1
cd /home/user/wt-ui && source /home/user/e2eenv.sh
PORT=3847 nohup node /home/user/wt-ui/node_modules/.bin/tsx server.ts > /home/user/e2e-scripts/server.log 2>&1 &
echo $! > $PIDFILE
for i in $(seq 1 60); do curl -s -o /dev/null http://127.0.0.1:3847/api/health && break; sleep 1; done
echo "server pid $(cat $PIDFILE)"; tail -3 /home/user/e2e-scripts/server.log

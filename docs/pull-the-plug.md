# Pull-the-plug drill, 2026-12-23

Separate short drill shift (`drill-2026-12-23`, 1s pass interval) so the real
shift log stays untouched. The process was killed with `kill -9` while the
analyst step of pass 0 (express) was running, after the scout checkpoint.
On resume, Omega picked up from that checkpoint: input and scout were not
repeated, analyst ran, and pass 0 finished succeeded. Full event log:
`runs/drill-2026-12-23.jsonl`. The drill shift was stopped after the proof;
it was not run to completion.

```text
$ node src/shift.mjs start drill-2026-12-23
{"ts":"2026-12-23T07:30:10.961Z","event":"pass_started","index":0,"package":"express"}
{"ts":"2026-12-23T07:30:18.403Z","event":"checkpoint","passIndex":0,"superstep":1,"completed":["input","scout"],"next":["analyst"]}
$ kill -9 5653   # pull the plug mid-pass, analyst step running
process killed, exit=137
$ node src/shift.mjs resume drill-2026-12-23
{"ts":"2026-12-23T07:30:34.430Z","event":"shift_resumed","passesDone":0,"nextIndex":0}
{"ts":"2026-12-23T07:30:34.459Z","event":"pass_resuming_from_checkpoint","index":0,"completed":["input","scout"],"next":["analyst"]}
{"ts":"2026-12-23T07:31:39.491Z","event":"pass_finished","index":0,"package":"express","status":"succeeded"}
```

The same resume path carried the real shift: the host died after pass 2 on
2026-12-20, and `runs/night-2026-12-21.jsonl` shows every `shift_resumed`
event until `shift_completed` on 2026-12-23 07:28 UTC.

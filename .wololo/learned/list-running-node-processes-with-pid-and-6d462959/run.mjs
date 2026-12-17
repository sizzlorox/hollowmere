import { execFileSync } from 'node:child_process';
const rows = [];
if (process.platform === 'win32') {
  const out = execFileSync('powershell', ['-NoProfile', '-Command', "Get-CimInstance Win32_Process | Where-Object Name -eq 'node.exe' | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress"], { encoding: 'utf8' }).trim();
  if (out) for (const p of [].concat(JSON.parse(out))) rows.push([String(p.ProcessId), p.CommandLine || '']);
} else {
  const out = execFileSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8' });
  for (const line of out.split('\n')) {
    const m = line.trim().match(/^(\d+)\s+(.*)$/);
    if (m && /(^|\/)node(\s|$)/.test(m[2])) rows.push([m[1], m[2]]);
  }
}
console.log(`${rows.length} node process(es)`);
for (const [pid, cmd] of rows) console.log(`${pid}\t${cmd.slice(0, 200)}`);

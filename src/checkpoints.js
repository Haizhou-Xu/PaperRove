// Session-only, bounded. Store completed evidence notes and a digest, not PDF text or keys.
const jobs = new Map();
export function clearJobs() {
  jobs.clear();
}
export function clearContextJobs(context) {
  for (const job of jobs.values()) if (job.context === context) removeJob(job);
}
export function removeJob(job) {
  if (job && jobs.get(job.slot) === job) jobs.delete(job.slot);
}
export function recentJob(context) {
  return [...jobs.values()].reverse().find((job) => job.context === context && job.notes.length);
}
export async function prepareJob({
  context,
  id,
  question,
  parts,
  refs,
  task,
  cfg,
  profile,
  route,
  crypto,
}) {
  const slot = JSON.stringify([context, id]);
  const signature = JSON.stringify([
    refs.map((r) => [r.library, r.key, r.pdf]),
    task,
    cfg.budget,
    cfg.system,
    cfg.language,
    profile.id,
    profile.provider,
    profile.url,
    profile.route,
    profile.executable,
    profile.model,
    profile.effort,
    route,
    parts,
  ]);
  const digest = Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(signature))),
  ).join('.');
  const prior = jobs.get(slot);
  if (prior?.digest === digest) return prior;
  return { slot, context, digest, question, id, count: parts.length, notes: [] };
}
export function keepJob(job) {
  jobs.delete(job.slot);
  jobs.set(job.slot, job);
  while (jobs.size > 4) jobs.delete(jobs.keys().next().value);
}

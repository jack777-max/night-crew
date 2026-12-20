export function health() {
  return { ok: true, service: "sample-service" };
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  console.log(JSON.stringify(health()));
}

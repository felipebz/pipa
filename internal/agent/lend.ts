// pipa puts this extension on a host for one run of omp, whose models then come
// from the omp of pipa's machine, through the tunnel of the ssh that started it.
import { Database } from "bun:sqlite";
import { readFileSync, rmSync } from "node:fs";
import { connect } from "node:net";
import { networkInterfaces } from "node:os";

type Gateway = { port: number; token: string; providers: string[] };

// The token leaves the disk at once. omp may load the extension again in this
// process, which keeps it; a worker thread has none, and registers nothing.
const kept = globalThis as { [key: symbol]: Gateway | undefined };
const key = Symbol.for("pipa.gateway");
const file = import.meta.dir + "/gateway.json";
try {
	kept[key] ??= JSON.parse(readFileSync(file, "utf8"));
} catch {}
rmSync(file, { force: true });
const gateway = kept[key];
const started = Date.now();

function answers(host: string, port: number): Promise<boolean> {
	return new Promise(resolve => {
		const socket = connect({ host, port });
		const end = (open: boolean) => {
			socket.destroy();
			resolve(open);
		};
		socket.setTimeout(500, () => end(false));
		socket.on("connect", () => end(true));
		socket.on("error", () => end(false));
	});
}

// sshd listens on every address when its GatewayPorts says so, whatever ssh asks for.
async function exposed(port: number): Promise<boolean> {
	const own = Object.values(networkInterfaces()).flatMap(list => list ?? []);
	const outside = own.filter(a => !a.internal && !a.address.startsWith("fe80:"));
	return (await Promise.all(outside.map(a => answers(a.address, port)))).includes(true);
}

function giveUp(why: string): never {
	console.error("pipa: " + why);
	process.exit(1);
}

type Model = { provider: string };

// The gateway's models, as it describes them. omp reads them again by itself,
// and knows more of each, but only after it chose the conversation's model: one
// it has never heard of would keep the conversation from opening.
async function modelsOf({ port, token }: Gateway): Promise<Model[]> {
	const response = await fetch(`http://127.0.0.1:${port}/v1/pi/models`, {
		headers: { authorization: `Bearer ${token}` },
		signal: AbortSignal.timeout(20_000),
	});
	if (!response.ok) throw new Error(`it answered ${response.status}`);
	return ((await response.json()) as { models: Model[] }).models;
}

let ready = false;
let open = false;

export default async function lendExtension(pi: any) {
	if (!gateway) return;
	const { port, token, providers } = gateway;
	const register = (models?: Model[]) => {
		for (const provider of providers) {
			const own = models && { models: models.filter(model => model.provider === provider) };
			pi.registerProvider(provider, { baseUrl: `http://127.0.0.1:${port}`, transport: "pi-native", apiKey: token, ...own });
		}
	};
	// A subagent loads it too.
	if (ready) return register();
	if (await exposed(port)) giveUp("the tunnel is open to other machines");
	register(await modelsOf(gateway).catch(error => giveUp(`the gateway cannot be used: ${error}`)));
	ready = true;
	pi.on("session_start", () => {
		if (open) return;
		open = true;
		for (const provider of providers) pi.unregisterProvider(provider);
		register();
	});

	// omp keeps the lists of models it reads under names of this tunnel's, which will never come back.
	const forget = () => {
		try {
			const db = new Database(pi.pi.getAgentDir() + "/models.db", { readwrite: true, create: false });
			db.run("PRAGMA busy_timeout = 500");
			for (const provider of providers) {
				for (const table of ["model_cache", "model_cache_freshness"]) {
					db.run(`DELETE FROM ${table} WHERE provider_id LIKE ? AND updated_at >= ?`, [`${provider}:pi-native%`, started]);
				}
			}
			db.close();
		} catch {}
	};
	// The connection may be lost with a request going on: omp then skips the second.
	pi.on("session_shutdown", (_event: unknown, ctx: any) => {
		if (ctx?.agent?.kind !== "sub") forget();
	});
	process.on("exit", forget);
}

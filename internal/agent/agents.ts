// pipa loads this extension in an omp of its own to list the kinds of subagent
// of the folder it is in: no RPC command says them.
export default async function agentsExtension() {
	const { writeSync } = await import("node:fs");
	const list = async () => {
		const { discoverAgents } = await import("@oh-my-pi/pi-coding-agent/task/discovery");
		// This omp has --no-extensions, which leaves out the agents of extension
		// packages; "merge" reads them, without running the packages.
		const { agents } = await discoverAgents(process.cwd(), undefined, { explicit: [], mode: "merge" } as any);
		return {
			agents: agents.map((a: any) => ({
				name: a.name,
				description: [...String(a.description ?? "").replace(/\s+/g, " ").trim()].slice(0, 300).join(""),
				model: a.model ?? [],
				source: a.source,
			})),
		};
	};
	const said = await list().catch((error: unknown) => ({ error: String(error) }));
	const line = Buffer.from("\n" + process.env.PIPA_AGENTS + " " + JSON.stringify(said) + "\n");
	// A pipe takes a part of a long line at a time.
	for (let sent = 0; sent < line.length; ) {
		try {
			sent += writeSync(1, line, sent);
		} catch (error: any) {
			if (error.code !== "EAGAIN") throw error;
			await new Promise((resolve) => setTimeout(resolve, 5));
		}
	}
}

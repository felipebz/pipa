// pipa has the omp of a host load this extension to list the conversations of
// the folder it is in, with omp's own listing that changes nothing: the one its
// resume picker uses creates the folder's place, and puts backups back.
//
// It goes to the host in one line (listExtension): a comment has a line of its
// own, and every statement its semicolon.
export default async function (pi: any) {
	const { writeSync } = await import("node:fs");
	const { mark, limit } = JSON.parse(process.env.PIPA_LIST!);
	const omp = pi.pi;
	const list = async () => {
		const paths = await import("@oh-my-pi/pi-coding-agent/session/session-paths");
		const found = await omp.listRecentSessions({ limit: limit + 1, sessionDir: paths.sessionDirForCwd(process.cwd()) });
		const rows = found.slice(0, limit).filter((s: any) => !omp.isForeignSession(s));
		const { held, unknown } = omp.probeSessionLeases(rows.map((s: any) => s.id));
		// One omp cannot tell of may be open too.
		const open = new Set([...held, ...unknown]);
		return {
			more: found.length > limit,
			sessions: rows.map((s: any) => ({
				id: s.id,
				file: s.path,
				title: [...omp.sessionDisplayName(s)].slice(0, 300).join(""),
				modified: s.modified,
				model: s.model,
				parent: s.parentSessionPath,
				trigger: s.forkTrigger,
				branchOf: s.branchOf,
				held: open.has(s.id),
			})),
		};
	};
	const said = await list().catch((error: unknown) => ({ error: String(error) }));
	const line = Buffer.from("\n" + mark + " list " + JSON.stringify(said) + "\n");
	// A pipe takes a part of a long line at a time.
	for (let sent = 0; sent < line.length; ) {
		try {
			sent += writeSync(1, line, sent);
		} catch (error: any) {
			if (error.code !== "EAGAIN") throw error;
			await new Promise((resolve) => setTimeout(resolve, 5));
		}
	}
	// Before omp starts anything of the host's.
	process.exit(0);
}

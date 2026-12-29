// pipa has omp load this extension to learn where it keeps the conversations of
// a folder and of the other checkouts of its repository, as its resume picker
// lists them together. It only looks: nothing is created or moved.
import { writeSync } from "node:fs";

export default async function familyExtension() {
	const { mark, cwd } = JSON.parse(process.env.PIPA_FAMILY!);
	const find = async () => {
		const paths = await import("@oh-my-pi/pi-coding-agent/session/session-paths");
		const own = paths.sessionDirForCwd(cwd);
		return { dirs: [own, ...(await paths.worktreeSessionDirs(cwd, own))] };
	};
	const said = await find().catch((error: unknown) => ({ error: String(error) }));
	writeSync(1, `\n${mark} ${JSON.stringify(said)}\n`);
}

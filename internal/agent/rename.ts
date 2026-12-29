// pipa has omp load this extension to rename a conversation as its resume
// picker does: a process that opened the conversation would change it, and
// record that plan mode is off.
import { writeSync } from "node:fs";

export default async function renameExtension(pi: any) {
	const { mark, file, title, cwd } = JSON.parse(process.env.PIPA_RENAME!);
	const said = await pi.pi.SessionManager.renameSessionTitle(file, title, { cwd: cwd || undefined }).then(
		(name: string | null) => ({ name }),
		(error: unknown) => ({ error: String(error) }),
	);
	writeSync(1, `\n${mark} ${JSON.stringify(said)}\n`);
}

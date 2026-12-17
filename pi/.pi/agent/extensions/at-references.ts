/**
 * @prompt: and @skill: References Extension
 *
 * Adds `@prompt:<name>` and `@skill:<name>` autocomplete and input expansion
 * so prompt templates and skills can be referenced inline anywhere in a prompt
 * without invoking them as `/` slash commands.
 */

import { readdir, readFile, stat } from "node:fs/promises"
import { homedir } from "node:os"
import { basename, dirname, join, resolve } from "node:path"
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"
import {
	type AutocompleteItem,
	type AutocompleteProvider,
	type AutocompleteSuggestions,
	fuzzyFilter,
} from "@earendil-works/pi-tui"

type ResourceKind = "prompt" | "skill"

type ResourceEntry = {
	kind: ResourceKind
	name: string
	description: string
	path: string
}

type CacheState = {
	cwd: string
	expiresAt: number
	entries: ResourceEntry[]
}

const CACHE_TTL_MS = 2_000
const MAX_REF_SUGGESTIONS = 15

function getAgentDir(): string {
	return process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent")
}

function stripFrontmatter(raw: string): { frontmatter: Record<string, string>; body: string } {
	const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/)
	if (!match) {
		return { frontmatter: {}, body: raw }
	}

	const frontmatter: Record<string, string> = {}
	for (const line of match[1].split(/\r?\n/)) {
		const sep = line.indexOf(":")
		if (sep <= 0) continue
		const key = line.slice(0, sep).trim()
		const val = line.slice(sep + 1).trim().replace(/^["']|["']$/g, "")
		if (key && val) frontmatter[key] = val
	}

	return { frontmatter, body: match[2] }
}

function firstNonEmptyLine(text: string): string {
	for (const line of text.split(/\r?\n/)) {
		const trimmed = line.trim()
		if (trimmed) return trimmed.slice(0, 80)
	}
	return ""
}

async function existsDir(dir: string): Promise<boolean> {
	const info = await stat(dir).catch(() => null)
	return Boolean(info?.isDirectory())
}

async function findGitRoot(cwd: string): Promise<string | null> {
	let current = resolve(cwd)
	while (true) {
		const gitPath = join(current, ".git")
		const info = await stat(gitPath).catch(() => null)
		if (info) return current
		const parent = dirname(current)
		if (parent === current) return null
		current = parent
	}
}

async function collectPromptsFromDir(dir: string): Promise<ResourceEntry[]> {
	const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
	const results: ResourceEntry[] = []

	for (const entry of entries) {
		if (!entry.isFile() && !entry.isSymbolicLink()) continue
		if (!entry.name.endsWith(".md")) continue

		const fullPath = join(dir, entry.name)
		const raw = await readFile(fullPath, "utf8").catch(() => null)
		if (raw === null) continue

		const parsed = stripFrontmatter(raw)
		const name = entry.name.slice(0, -3)
		const description = parsed.frontmatter.description || firstNonEmptyLine(parsed.body)
		results.push({ kind: "prompt", name, description, path: fullPath })
	}

	return results
}

async function collectSkillsFromDir(dir: string): Promise<ResourceEntry[]> {
	if (!(await existsDir(dir))) return []

	const results: ResourceEntry[] = []
	const queue = [dir]

	while (queue.length > 0) {
		const current = queue.shift()!
		const entries = await readdir(current, { withFileTypes: true }).catch(() => [])

		const skillFile = entries.find((e) => (e.isFile() || e.isSymbolicLink()) && e.name === "SKILL.md")
		if (skillFile) {
			const fullPath = join(current, "SKILL.md")
			const raw = await readFile(fullPath, "utf8").catch(() => null)
			if (raw !== null) {
				const parsed = stripFrontmatter(raw)
				const name = parsed.frontmatter.name || basename(current)
				const description = parsed.frontmatter.description || firstNonEmptyLine(parsed.body)
				results.push({ kind: "skill", name, description, path: fullPath })
			}
			continue
		}

		for (const entry of entries) {
			if (!entry.isDirectory() && !entry.isSymbolicLink()) continue
			if (entry.name.startsWith(".") || entry.name === "node_modules") continue
			queue.push(join(current, entry.name))
		}
	}

	return results
}

async function discoverResources(cwd: string): Promise<ResourceEntry[]> {
	const agentDir = getAgentDir()
	const gitRoot = await findGitRoot(cwd)

	const promptDirs = [join(agentDir, "prompts"), join(cwd, ".pi", "prompts")]
	const skillDirs = [join(agentDir, "skills"), join(homedir(), ".agents", "skills")]

	const ancestorAgentSkillDirs: string[] = []
	let dir = resolve(cwd)
	while (true) {
		ancestorAgentSkillDirs.unshift(join(dir, ".agents", "skills"))
		if (gitRoot && dir === gitRoot) break
		const parent = dirname(dir)
		if (parent === dir || (!gitRoot && parent !== dir)) break
		dir = parent
	}
	skillDirs.push(...ancestorAgentSkillDirs, join(cwd, ".pi", "skills"))

	const promptLists = await Promise.all(promptDirs.map(collectPromptsFromDir))
	const skillLists = await Promise.all(skillDirs.map(collectSkillsFromDir))

	const deduped = new Map<string, ResourceEntry>()
	for (const list of [...promptLists, ...skillLists]) {
		for (const item of list) {
			deduped.set(`${item.kind}:${item.name}`, item)
		}
	}

	return Array.from(deduped.values()).sort((a, b) => a.name.localeCompare(b.name))
}

function toAutocompleteItem(entry: ResourceEntry): AutocompleteItem {
	const token = `@${entry.kind}:${entry.name}`
	const tag = entry.kind === "prompt" ? "[prompt]" : "[skill]"
	return {
		value: token,
		label: token,
		description: entry.description ? `${tag} ${entry.description}` : tag,
	}
}

function extractAtToken(textBeforeCursor: string): string | undefined {
	const match = textBeforeCursor.match(/(?:^|[ \t])@([^\s@]*)$/)
	return match?.[1]
}

function filterResources(entries: ResourceEntry[], token: string): AutocompleteItem[] {
	const promptPrefix = "prompt:"
	const skillPrefix = "skill:"

	if (token.startsWith(promptPrefix)) {
		const query = token.slice(promptPrefix.length)
		const prompts = entries.filter((e) => e.kind === "prompt")
		const matched = query ? fuzzyFilter(prompts, query, (e) => `${e.name} ${e.description}`) : prompts
		return matched.slice(0, MAX_REF_SUGGESTIONS).map(toAutocompleteItem)
	}

	if (token.startsWith(skillPrefix)) {
		const query = token.slice(skillPrefix.length)
		const skills = entries.filter((e) => e.kind === "skill")
		const matched = query ? fuzzyFilter(skills, query, (e) => `${e.name} ${e.description}`) : skills
		return matched.slice(0, MAX_REF_SUGGESTIONS).map(toAutocompleteItem)
	}

	const matched = token
		? fuzzyFilter(entries, token, (e) => `${e.kind}:${e.name} ${e.description}`)
		: entries
	return matched.slice(0, MAX_REF_SUGGESTIONS).map(toAutocompleteItem)
}

function createResourceAutocompleteProvider(
	current: AutocompleteProvider,
	getResources: () => Promise<ResourceEntry[]>,
): AutocompleteProvider {
	return {
		triggerCharacters: ["@"],
		async getSuggestions(lines, cursorLine, cursorCol, options): Promise<AutocompleteSuggestions | null> {
			const currentLine = lines[cursorLine] ?? ""
			const textBeforeCursor = currentLine.slice(0, cursorCol)
			const token = extractAtToken(textBeforeCursor)
			if (token === undefined) {
				return current.getSuggestions(lines, cursorLine, cursorCol, options)
			}

			const entries = await getResources()
			if (options.signal.aborted) return null

			const refItems = filterResources(entries, token)

			if (token.startsWith("prompt:") || token.startsWith("skill:")) {
				if (refItems.length === 0) return null
				return { prefix: `@${token}`, items: refItems }
			}

			const baseResult = await current.getSuggestions(lines, cursorLine, cursorCol, options)
			if (options.signal.aborted) return null

			if (!baseResult) {
				return refItems.length > 0 ? { prefix: `@${token}`, items: refItems } : null
			}

			const items = token ? [...refItems, ...baseResult.items] : [...baseResult.items, ...refItems]
			return { prefix: baseResult.prefix, items }
		},

		applyCompletion(lines, cursorLine, cursorCol, item, prefix) {
			return current.applyCompletion(lines, cursorLine, cursorCol, item, prefix)
		},

		shouldTriggerFileCompletion(lines, cursorLine, cursorCol) {
			return current.shouldTriggerFileCompletion?.(lines, cursorLine, cursorCol) ?? true
		},
	}
}

async function expandReferences(text: string, entries: ResourceEntry[]): Promise<string | null> {
	const pattern = /(^|\s)@(prompt|skill):([A-Za-z0-9_.-]+)/g
	const matches = Array.from(text.matchAll(pattern))
	if (matches.length === 0) return null

	const entryMap = new Map(entries.map((e) => [`${e.kind}:${e.name}`, e]))
	let changed = false
	let result = ""
	let lastIndex = 0

	for (const match of matches) {
		const fullMatch = match[0]
		const leading = match[1]
		const kind = match[2] as ResourceKind
		const name = match[3]
		const index = match.index ?? 0

		result += text.slice(lastIndex, index)
		lastIndex = index + fullMatch.length

		const entry = entryMap.get(`${kind}:${name}`)
		if (!entry) {
			result += fullMatch
			continue
		}

		const raw = await readFile(entry.path, "utf8").catch(() => null)
		if (raw === null) {
			result += fullMatch
			continue
		}

		const body = stripFrontmatter(raw).body.trim()
		const replacement =
			kind === "skill" ? `<skill name="${entry.name}" path="${entry.path}">\n${body}\n</skill>` : body

		result += `${leading}${replacement}`
		changed = true
	}

	result += text.slice(lastIndex)
	return changed ? result : null
}

export default function (pi: ExtensionAPI): void {
	let cache: CacheState | null = null

	const getResources = async (cwd: string): Promise<ResourceEntry[]> => {
		const now = Date.now()
		if (cache && cache.cwd === cwd && cache.expiresAt > now) {
			return cache.entries
		}

		const entries = await discoverResources(cwd)
		cache = { cwd, expiresAt: now + CACHE_TTL_MS, entries }
		return entries
	}

	pi.on("session_start", (_event, ctx) => {
		cache = null
		void getResources(ctx.cwd)
		ctx.ui.addAutocompleteProvider((current) =>
			createResourceAutocompleteProvider(current, () => getResources(ctx.cwd)),
		)
	})

	pi.on("input", async (event, ctx) => {
		if (!event.text.includes("@prompt:") && !event.text.includes("@skill:")) {
			return { action: "continue" }
		}

		const entries = await getResources(ctx.cwd)
		const expanded = await expandReferences(event.text, entries)
		if (!expanded) return { action: "continue" }

		return { action: "transform", text: expanded, images: event.images }
	})
}

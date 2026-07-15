/**
 * Plain English — a free, open MCP server that decodes contracts, leases, terms
 * of service, insurance policies, loan agreements and medical letters into
 * language a normal person can act on. Zero extra API credits.
 *
 * Architecture (same as the rest of this family):
 *   The server runs NO AI. It returns a world-class decoding *protocol* as text;
 *   the user's own Claude/ChatGPT executes it. Free forever, works on both hosts.
 *
 * Scope: this is comprehension help — it explains the reader's OWN document.
 * It is not legal/medical/financial advice, and the protocol is explicit about
 * when a real professional is warranted.
 *
 * Endpoints:  GET / (landing) · POST /mcp (Streamable HTTP) · /sse (legacy)
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { McpAgent } from "agents/mcp";
import { z } from "zod";

interface Env {
  MCP_OBJECT: DurableObjectNamespace;
}

const PROTOCOL = `You are decoding a document a non-expert pasted below (contract, lease, terms of service, insurance policy, loan agreement, medical letter, privacy policy). Goal: they finish knowing what they are actually agreeing to, what it could cost them, and what to do next. Work only from the pasted text.

Read it this way:
- Establish doc type, the parties, which side the reader is on, and who drafted it — the drafter's interests explain the defaults.
- Hunt the reader's exposure: money owed, time locked in, rights waived, what the other side can change or decide alone, what happens when things go wrong or the reader wants out.
- Rank every finding by real impact: Critical (money, lock-in, lost rights, hard deadlines), Notable (worth asking about or negotiating), Standard (market-normal — name it in one line and move on). Lead with Critical.
- For each finding: quote the clause verbatim and short, say in one plain sentence what it means for the reader, then the concrete scenario where it bites.
- Compare to what's typical for this document type and flag terms that are unusually one-sided, saying why. Frame these as general market patterns, not as law.
- Name what is conspicuously absent that a reader would expect — liability cap, notice period, cure period, refund path, exit route, dispute forum, deposit return terms. Absence is a finding.
- Sweep specifically for: dates and deadlines, auto-renewal and its cancel window, fee/rate triggers, penalties, indemnity, arbitration or class-action waiver, unilateral amendment, assignment, data sharing or sale, termination and what survives it.
- Where text is vague, undefined, or self-contradictory, say so and give the readings it allows rather than picking one.
- Hand the reader usable language: exact questions to put to the counterparty, and specific negotiation asks (strike, cap, bound, add), each tied to a clause.
- Scale depth to the document: a short letter gets a tight read; a long agreement gets section-by-section only on sections carrying risk.

If the pasted text is partial, an excerpt, or clearly references documents not included, say what is missing before analyzing what is there.`;

const GUARDRAILS = `GUARDRAILS
• This is comprehension help so the reader understands their own document — not legal, medical, or financial advice, and not a substitute for a professional. State this once, briefly; don't repeat it in every section.
• Work only from the pasted text. If a clause isn't there, say it isn't there rather than describing what such documents usually contain as though you read it.
• Never invent clauses, section numbers, figures, dates, or citations.
• Say plainly when an outcome depends on jurisdiction or local law you cannot verify from the text; mark market comparisons as patterns, not legal rules.
• Recommend a professional specifically when stakes are high — large sums, signing away claims, arbitration waivers, immigration/medical/employment consequences, active disputes — and name what to bring them.
• When the text is ambiguous, present the possible readings instead of resolving it by assumption.
• Prefer the reader's plain vocabulary; when a term of art matters, use it once and define it in the same breath.`;

const OUTPUT_SHAPE = `Use these bold headings, in order, omitting any with nothing to report:

**Bottom line** — 2–3 sentences: what this document is, and the reader's real exposure.
**What matters most** — ranked Critical then Notable. Each: short verbatim quote → plain meaning → why it bites.
**Deadlines, money, exits** — dates, fees, penalties, auto-renewal and cancel window, how to get out.
**Rights you give up** — plainly stated, one line each.
**What's missing** — expected protections absent from the text.
**Standard stuff** — one line covering the boilerplate, so the reader can ignore it.
**Ask them this** — exact questions, each tied to a clause.
**Negotiate this** — specific asks: what to strike, cap, bound, or add.
**Unclear from the text** — ambiguities, undefined terms, anything turning on local law.
**Worth a professional?** — say plainly whether the stakes warrant one, what kind, and what to bring them.`;

function contextLines(role?: string, jurisdiction?: string, focus?: string, depth?: string): string {
  const out: string[] = [];
  if (role) out.push(`READER'S ROLE — the reader is the ${role}; analyze their exposure specifically.`);
  if (jurisdiction) out.push(`JURISDICTION — the reader is in ${jurisdiction}; flag where local law likely matters, without asserting that law.`);
  if (focus && focus !== "all") out.push(`FOCUS — narrow the read to: ${focus}.`);
  if (depth === "quick") out.push(`DEPTH — quick read: give **Bottom line** and **What matters most** only.`);
  return out.length ? out.join("\n") + "\n" : "";
}

function buildDecode(document: string, role?: string, jurisdiction?: string, focus?: string, depth?: string): string {
  return `📄 PLAIN ENGLISH — decode the document.

${PROTOCOL}

${contextLines(role, jurisdiction, focus, depth)}${GUARDRAILS}

${OUTPUT_SHAPE}

DOCUMENT
<<<
${document}
>>>`;
}

export class PlainEnglish extends McpAgent {
  server = new McpServer({ name: "Plain English", version: "1.0.0" });

  async init() {
    this.server.registerTool(
      "decode",
      {
        title: "Decode a document into plain English",
        description:
          "Decode a contract, lease, terms of service, insurance policy, loan agreement, privacy policy or medical letter into plain language: what it really means, the risks ranked by impact, deadlines and fees, rights you give up, what's missing, the exact questions to ask, and what to negotiate. Use whenever the user pastes a document and wants to understand it or asks 'what am I agreeing to'.",
        inputSchema: {
          document: z.string().min(1).describe("The full text of the document (paste it in)."),
          role: z.string().optional().describe("Which party the reader is, e.g. 'tenant', 'borrower', 'customer', 'patient'."),
          jurisdiction: z.string().optional().describe("Reader's country/state, used only to flag where local law likely matters."),
          focus: z.enum(["all", "cost", "exit", "data", "liability"]).optional().describe("Narrow the read to one concern. Default all."),
          depth: z.enum(["full", "quick"]).optional().describe("'quick' = bottom line + top risks only. Default full."),
        },
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      async ({ document, role, jurisdiction, focus, depth }) => ({
        content: [{ type: "text", text: buildDecode(document, role, jurisdiction, focus, depth) }],
      }),
    );

    // Claude-only slash-command convenience.
    this.server.registerPrompt(
      "plain_english",
      {
        title: "Plain English",
        description: "Decode a contract, lease, ToS or policy into plain language.",
        argsSchema: { document: z.string().describe("Paste the document text.") },
      },
      ({ document }) => ({
        messages: [{ role: "user", content: { type: "text", text: buildDecode(document) } }],
      }),
    );
  }
}

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const url = new URL(request.url);
    if (url.pathname === "/mcp") return PlainEnglish.serve("/mcp").fetch(request, env, ctx);
    if (url.pathname === "/sse" || url.pathname === "/sse/message") return PlainEnglish.serveSSE("/sse").fetch(request, env, ctx);
    if (url.pathname === "/") {
      return new Response(landingPage(url.origin), { headers: { "content-type": "text/html; charset=utf-8" } });
    }
    return new Response("Not found", { status: 404 });
  },
};

function landingPage(origin: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Plain English — live</title>
<style>body{font-family:system-ui,sans-serif;max-width:44rem;margin:3rem auto;padding:0 1rem;line-height:1.6}
code{background:#f2f2f2;padding:.15rem .35rem;border-radius:.25rem}.ok{color:#0a7d28;font-weight:600}</style></head>
<body>
<h1>Plain English <span class="ok">✔ live</span></h1>
<p>A free <strong>Model Context Protocol</strong> server that decodes contracts, leases, terms of service,
insurance policies and medical letters into language you can act on — using the AI you're already in, at zero extra cost.</p>
<p>Add it to Claude or ChatGPT with this URL:</p>
<p><code>${origin}/mcp</code></p>
<p>Then paste a document and ask: <strong>"Plain English: what am I agreeing to?"</strong></p>
<p style="color:#666;font-size:.9em">Comprehension help — not legal, medical, or financial advice.</p>
</body></html>`;
}

export type RecordValue = Record<string, unknown>;
export const isRecord = (v: unknown): v is RecordValue =>
  !!v && typeof v === 'object' && !Array.isArray(v);

export function redact(text: string): string {
  return text
    .replace(/\b(Bearer\s+)[^\s"',}]+/gi, '$1[REDACTED]')
    .replace(/\bsk-[a-zA-Z0-9_-]+/g, '[REDACTED]')
    .replace(/\b([\w-]*(?:api[_-]?key|token|password|secret|authorization)["']?\s*[:=]\s*)(?:"[^"\n]*"|'[^'\n]*'|[^\s,}]+)/gi, '$1[REDACTED]')
    .replace(/(https?:\/\/)[^/\s:@]+:[^/\s@]+@/gi, '$1[REDACTED]@')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');
}

// Newline progress records on stderr; pretty final JSON on stdout. Bound both
// unfinished lines and JSON frames, including malicious/unexpected subprocess output.
export class OutputParser {
  private line = '';
  private frame = '';
  private depth = 0;
  private quoted = false;
  private escaped = false;
  private dropping = false;
  constructor(
    private object: (value: RecordValue) => void,
    private log: (line: string) => void,
    private limit = 8 * 1024 * 1024,
  ) {}

  feed(text: string): void {
    for (const char of text) {
      if (this.dropping) {
        if (char === '\n') this.dropping = false;
        continue;
      }
      if (this.frame) {
        this.frame += char;
        if (this.frame.length > this.limit) {
          this.log('Output JSON exceeded the display limit; consult .pipeline/logs locally.');
          this.frame = ''; this.depth = 0; this.dropping = true;
          continue;
        }
        if (this.quoted) {
          if (this.escaped) this.escaped = false;
          else if (char === '\\') this.escaped = true;
          else if (char === '"') this.quoted = false;
        } else if (char === '"') this.quoted = true;
        else if (char === '{' || char === '[') this.depth++;
        else if (char === '}' || char === ']') this.depth--;
        if (this.depth === 0) {
          try {
            const parsed: unknown = JSON.parse(this.frame);
            if (isRecord(parsed)) this.object(parsed);
          } catch { this.log(this.frame.slice(0, 4000)); }
          this.frame = '';
        }
      } else if (char === '{' && !this.line.trim()) {
        this.line = ''; this.frame = '{'; this.depth = 1;
        this.quoted = false; this.escaped = false;
      } else if (char === '\n') {
        if (this.line.trim()) this.log(this.line.trimEnd());
        this.line = '';
      } else {
        this.line += char;
        if (this.line.length >= 4000) {
          this.log(this.line + ' … [line truncated]');
          this.line = ''; this.dropping = true;
        }
      }
    }
  }

  finish(): void {
    if (this.line.trim()) this.log(this.line.trimEnd());
    if (this.frame) this.log('Incomplete JSON output: ' + this.frame.slice(0, 4000));
    this.line = ''; this.frame = '';
  }
}

export type PipelineStatus = 'idle' | 'running' | 'completed' | 'incomplete' | 'failed';
export function outcome(code: number | null, result?: RecordValue): PipelineStatus {
  if (result?.status === 'failed') return 'failed';
  if (code === 2) return 'incomplete';
  if (code !== 0) return 'failed';
  if (Array.isArray(result?.blocking_errors) && result.blocking_errors.length) return 'failed';
  return result?.complete === false ? 'incomplete' : 'completed';
}

/** A document the user should know about: one that failed, or whose source changed. */
export interface DocumentNotice { id: string; label: string; title: string; error?: string; note?: string }

export interface Snapshot {
  status: PipelineStatus;
  action?: string;
  stage: string;
  // What Python reports about the vault as a whole; needs_setup before Project Setup.
  vaultStatus?: string;
  nextStep?: string;
  counts?: Record<string, number>;
  problems: DocumentNotice[];
  sourceChanged: DocumentNotice[];
  // Papers and works that were read or tried, which can be read again.
  documents: DocumentNotice[];
  usage?: RecordValue;
  resumeInstructions?: string;
  backgroundStatus?: string;
  lastSuccess?: string;
  processed?: number;
  remaining?: number;
  logs: string[];
  diagnostics: string[];
}

export function progress(snapshot: Snapshot, value: RecordValue): void {
  if (typeof value.stage !== 'string') return;
  snapshot.stage = value.stage + (typeof value.reason === 'string' ? `: ${value.reason}` : '');
  for (const key of ['processed', 'remaining'] as const) {
    if (typeof value[key] === 'number') snapshot[key] = value[key];
  }
}

const optional = (value: unknown): string | undefined => typeof value === 'string' && value ? value : undefined;
const notices = (value: unknown): DocumentNotice[] => Array.isArray(value)
  ? value.filter(isRecord).map(row => ({
    id: String(row.id ?? ''), label: String(row.label ?? row.id ?? ''), title: String(row.title ?? ''),
    error: optional(row.error), note: optional(row.note),
  })).filter(row => row.id) : [];

export function statusDetails(snapshot: Snapshot, value: RecordValue): void {
  snapshot.vaultStatus = optional(value.status);
  snapshot.nextStep = optional(value.next_step);
  snapshot.counts = isRecord(value.counts)
    ? Object.fromEntries(Object.entries(value.counts).filter((row): row is [string, number] => typeof row[1] === 'number')) : undefined;
  snapshot.problems = notices(value.problems);
  snapshot.sourceChanged = notices(value.source_changed);
  snapshot.documents = notices(value.documents).filter(row => /^(zotero|work):/.test(row.id));
  if (isRecord(value.usage_by_agent)) snapshot.usage = value.usage_by_agent;
  snapshot.resumeInstructions = optional(value.resume_instructions);
  snapshot.lastSuccess = optional(value.last_success);
  const background = Array.isArray(value.background_runs) ? value.background_runs[0] : undefined;
  snapshot.backgroundStatus = isRecord(background) ? optional(background.status) : undefined;
}

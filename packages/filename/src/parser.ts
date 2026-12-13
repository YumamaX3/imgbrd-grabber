import { AppError } from '@grabber/shared';

export interface RootNode {
  type: 'root';
  exprs: FilenameNode[];
}

export interface TextNode {
  type: 'text';
  text: string;
}

export interface VariableNode {
  type: 'variable';
  name: string;
  options: Record<string, string>;
}

export interface JavaScriptNode {
  type: 'javascript';
  script: string;
}

export interface ConditionalNode {
  type: 'conditional';
  condition: ConditionNode;
  ifTrue: FilenameNode | null;
  ifFalse: FilenameNode | null;
}

export interface ConditionIgnoreNode {
  type: 'condition-ignore';
  node: ConditionNode;
}

export interface ConditionInvertNode {
  type: 'condition-invert';
  node: ConditionNode;
}

export interface ConditionJavaScriptNode {
  type: 'condition-javascript';
  script: string;
}

export interface ConditionTagNode {
  type: 'condition-tag';
  tag: string;
}

export interface ConditionTokenNode {
  type: 'condition-token';
  name: string;
  options: Record<string, string>;
}

export interface ConditionOpNode {
  type: 'condition-op';
  op: 'and' | 'or';
  left: ConditionNode;
  right: ConditionNode;
}

export type ConditionNode =
  | ConditionIgnoreNode
  | ConditionInvertNode
  | ConditionJavaScriptNode
  | ConditionTagNode
  | ConditionTokenNode
  | ConditionOpNode;

export type FilenameNode =
  | RootNode
  | TextNode
  | VariableNode
  | JavaScriptNode
  | ConditionalNode
  | ConditionNode;

/** Syntax error in a filename template, with a line-accurate position. */
export class FilenameSyntaxError extends AppError {
  readonly index: number;
  readonly line: number;
  readonly column: number;

  constructor(message: string, template: string, index: number) {
    const { line, column } = lineColumn(template, index);
    super('VALIDATION', `${message} (line ${line}, column ${column})`, undefined, { index, line, column });
    this.name = 'FilenameSyntaxError';
    this.index = index;
    this.line = line;
    this.column = column;
  }
}

/** 1-based line/column for an index. Lines are split on \n (with \r\n counting as one). */
export function lineColumn(template: string, index: number): { line: number; column: number } {
  const clamped = Math.max(0, Math.min(index, template.length));
  let line = 1;
  let lineStart = 0;
  for (let i = 0; i < clamped; i++) {
    const c = template[i];
    if (c === '\n') {
      line++;
      lineStart = i + 1;
    } else if (c === '\r' && template[i + 1] !== '\n') {
      line++;
      lineStart = i + 1;
    }
  }
  return { line, column: clamped - lineStart + 1 };
}

/**
 * Mirrors the upstream parser in Updated/
 * src/lib/src/filename/filename-parser.cpp (HEAD): ESCAPE '^' plus doubled
 * '<'/'>' are escape sequences everywhere readUntil/indexOf look for
 * delimiters, `javascript:` swallows the rest of the string, and
 * conditionals come in two shapes: the legacy <tokens/text...>"tag"...
 * form (no '?' before the first '>') and the <cond?then:else> form.
 */
export class FilenameParser {
  private readonly str: string;
  private index = 0;
  private parenthesisDepth = 0;

  constructor(template: string) {
    this.str = template;
  }

  parseRoot(): RootNode {
    const exprs: FilenameNode[] = [];
    while (!this.finished()) {
      const before = this.index;
      exprs.push(this.parseExpr());
      if (this.index === before) throw this.fail('Unexpected character', before);
    }
    return { type: 'root', exprs };
  }

  parseCondition(): ConditionNode {
    return this.parseConditionNode();
  }

  private fail(message: string, index: number): FilenameSyntaxError {
    return new FilenameSyntaxError(message, this.str, index);
  }

  private finished(): boolean {
    return this.index >= this.str.length;
  }

  private peek(): string {
    return this.finished() ? '\0' : this.str[this.index]!;
  }

  private peekAt(offset: number): string {
    const i = this.index + offset;
    return i >= 0 && i < this.str.length ? this.str[i]! : '\0';
  }

  private skipSpaces(): void {
    while (!this.finished() && /\s/.test(this.peek())) this.index++;
  }

  private isEscapeAt(i: number): boolean {
    const c = this.str[i]!;
    return c === '^' || ((c === '<' || c === '>') && i < this.str.length - 1 && c === this.str[i + 1]);
  }

  private indexOf(chars: readonly string[], max = -1): number {
    let escapeNext = false;
    const limit = max < 0 ? this.str.length : Math.min(max, this.str.length);
    for (let i = this.index; i < limit; i++) {
      const c = this.str[i]!;
      const isEscape = this.isEscapeAt(i);
      if (isEscape && !escapeNext) {
        escapeNext = true;
      } else if (chars.includes(c) && !escapeNext) {
        return i;
      }
      if (!isEscape && escapeNext) escapeNext = false;
    }
    return -1;
  }

  private readUntil(chars: readonly string[], allowEnd = false): string {
    let ret = '';
    let escapeNext = false;
    while (!this.finished()) {
      const c = this.str[this.index]!;
      const isEscape = this.isEscapeAt(this.index);
      if (isEscape && !escapeNext) {
        escapeNext = true;
      } else {
        if (chars.includes(c) && !escapeNext) return ret;
        ret += c;
      }
      if (!isEscape && escapeNext) escapeNext = false;
      this.index++;
    }
    if (!allowEnd) throw this.fail('Unexpected EOF', this.index);
    return ret;
  }

  private parseExprs(chars: readonly string[]): FilenameNode {
    const exprs: FilenameNode[] = [];
    while (!this.finished() && !chars.includes(this.peek())) {
      const before = this.index;
      exprs.push(this.parseExpr(chars));
      if (this.index === before) throw this.fail('Unexpected character', before);
    }
    return exprs.length === 1 ? exprs[0]! : { type: 'root', exprs };
  }

  private parseExpr(addChars: readonly string[] = []): FilenameNode {
    if (this.str.startsWith('javascript:', this.index)) return this.parseJavaScript();
    const txt = this.readUntil(['<', '%', ...addChars], true);
    if (txt.length === 0) {
      const p = this.peek();
      if (p === '<' && (this.index >= this.str.length - 1 || this.str[this.index + 1] !== '<')) return this.parseConditional();
      if (p === '%') return this.parseVariable();
    }
    return { type: 'text', text: txt };
  }

  private parseJavaScript(): JavaScriptNode {
    this.index += 'javascript:'.length;
    const script = this.str.slice(this.index);
    this.index = this.str.length;
    return { type: 'javascript', script };
  }

  private parseVariable(): VariableNode {
    this.index++; // %
    const name = this.readUntil([':', '%']);
    const options: Record<string, string> = {};
    while (this.peek() !== '%') {
      this.index++; // : or ,
      const opt = this.readUntil(['=', ',', '%']);
      let val = '';
      if (this.peek() === '=') {
        this.index++; // =
        val = this.readUntil([',', '%']);
      }
      options[opt] = val;
    }
    this.index++; // %
    return { type: 'variable', name, options };
  }

  private parseConditional(): ConditionalNode {
    this.index++; // <
    let condition: ConditionNode;
    let ifTrue: FilenameNode | null = null;
    let ifFalse: FilenameNode | null = null;

    const endIndex = this.indexOf(['>']);
    const sepIndex = this.indexOf(['?'], endIndex);
    if (sepIndex < 0) {
      const exprs: FilenameNode[] = [];
      const conds: ConditionNode[] = [];
      const stop = ['>', '-', '!', '"', '%'];
      const stopCond = ['"', '%'];
      while (this.peek() !== '>') {
        if (this.finished()) throw this.fail("Expected '>' at the end of conditional", this.index);
        const notStop = !stop.includes(this.peek());
        if (notStop) {
          const xpr = this.parseExpr(stop);
          // parseExpr returns '' at a nested '<': leave the marker for the
          // merge/condition steps below instead of stalling on empty text.
          if (!(xpr.type === 'text' && xpr.text === '')) exprs.push(xpr);
        }
        const next = this.peekAt(1);
        if (
          (this.peek() === '-' || this.peek() === '!') &&
          this.index + 1 < this.str.length &&
          (!stopCond.includes(next) || next === '>')
        ) {
          const xpr = this.parseExpr(['>', '"', '%']);
          if (notStop) {
            const last = exprs[exprs.length - 1];
            if (xpr.type === 'text' && last?.type === 'text') last.text += xpr.text;
            else exprs.push(xpr);
          } else {
            exprs.push(xpr);
          }
        }
        if (this.peek() !== '>') {
          if (this.peek() === '<') {
            exprs.push(this.parseExpr(stop));
            break;
          }
          const cond = this.parseSingleCondition(true);
          conds.push(cond);
          exprs.push(cond);
        }
        if (this.peek() === '>') break;
        if (this.finished()) throw this.fail("Expected '>' at the end of conditional", this.index);
      }
      if (conds.length === 0) throw this.fail('No condition found in conditional', this.index);
      condition = conds[0]!;
      for (let i = 1; i < conds.length; i++) {
        condition = { type: 'condition-op', op: 'and', left: condition, right: conds[i]! };
      }
      ifTrue = exprs.length === 1 ? exprs[0]! : { type: 'root', exprs };
    } else {
      condition = this.parseConditionNode();
      if (this.finished() || this.peek() !== '?') throw this.fail("Expected '?' after condition", this.index);
      this.index++; // ?
      ifTrue = this.parseExprs([':', '>']);
      if (this.peek() === ':') {
        this.index++; // :
        ifFalse = this.parseExprs(['>']);
      }
      if (this.finished() || this.peek() !== '>') throw this.fail("Expected '>' at the end of conditional", this.index);
    }

    this.index++; // >
    return { type: 'conditional', condition, ifTrue, ifFalse };
  }

  private parseConditionNode(): ConditionNode {
    if (this.str.startsWith('javascript:', this.index)) return this.parseConditionJavaScript();
    this.skipSpaces();
    const opsStack: Array<'&' | '|'> = [];
    const termStack: ConditionNode[] = [];
    termStack.push(this.parseSingleCondition());

    const foldTop = (): void => {
      const right = termStack.pop()!;
      const left = termStack.pop()!;
      const opC = opsStack.pop()!;
      termStack.push({ type: 'condition-op', op: opC === '&' ? 'and' : 'or', left, right });
    };

    while (!this.finished()) {
      this.skipSpaces();
      if (this.finished()) break;
      const p = this.peek();
      const c: string = p === '"' || p === '%' ? '&' : p;
      if (c !== '&' && c !== '|') break;
      const prec = c === '&' ? 2 : 1;
      while (opsStack.length > 0) {
        const stackPrec = opsStack[opsStack.length - 1] === '&' ? 2 : 1;
        if (prec > stackPrec) break;
        foldTop();
      }
      opsStack.push(c as '&' | '|');
      if (p === c) {
        this.index++;
        this.skipSpaces();
      }
      termStack.push(this.parseSingleCondition());
    }
    while (opsStack.length > 0) foldTop();
    this.skipSpaces();
    return termStack.pop()!;
  }

  private parseSingleCondition(legacy = false): ConditionNode {
    const c = this.peek();

    if (c === '(') {
      this.index++; // (
      this.parenthesisDepth++;
      const ret = this.parseConditionNode();
      if (this.finished() || this.peek() !== ')') {
        throw this.fail("Expected ')' after condition in parenthesis", this.index);
      }
      this.index++; // )
      this.parenthesisDepth--;
      return ret;
    }

    if (legacy && c === '-') return this.parseConditionIgnore();
    if (c === '!' || c === '-') return this.parseConditionInvert();
    if (c === '%') return this.parseConditionToken();
    if (c === '"') return this.parseConditionTag(true);
    if (!legacy) return this.parseConditionTag(false);

    throw this.fail("Expected '!', '%' or '\"' for condition", this.index);
  }

  private parseConditionIgnore(): ConditionIgnoreNode {
    this.index++; // -
    return { type: 'condition-ignore', node: this.parseSingleCondition(true) };
  }

  private parseConditionInvert(): ConditionInvertNode {
    this.index++; // ! or -
    return { type: 'condition-invert', node: this.parseSingleCondition() };
  }

  private parseConditionJavaScript(): ConditionJavaScriptNode {
    this.index += 'javascript:'.length;
    const script = this.str.slice(this.index);
    this.index = this.str.length;
    return { type: 'condition-javascript', script };
  }

  private parseConditionTag(quotes: boolean): ConditionTagNode {
    if (quotes) this.index++; // "
    const tag = quotes
      ? this.readUntil(['"'])
      : this.parenthesisDepth === 0
        ? this.readUntil([' ', '&', '|', '?'], true)
        : this.readUntil([' ', '&', '|', '?', ')'], true);
    if (quotes) this.index++; // "
    return { type: 'condition-tag', tag };
  }

  private parseConditionToken(): ConditionTokenNode {
    const variable = this.parseVariable();
    return { type: 'condition-token', name: variable.name, options: variable.options };
  }
}

/** Parse a filename template into an AST root. */
export function parseTemplate(template: string): RootNode {
  return new FilenameParser(template).parseRoot();
}

/** Parse a standalone conditional expression (e.g. for conditional-filename entries). */
export function parseCondition(template: string): ConditionNode {
  return new FilenameParser(template).parseCondition();
}

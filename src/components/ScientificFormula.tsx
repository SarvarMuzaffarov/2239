import React from 'react';

export const FORMULA_SNIPPETS: Array<{ label: string; snippet: string; title: string }> = [
  { label: 'H₂O', snippet: 'H_{2}O', title: 'Pastki indeks (subskript)' },
  { label: 'x²', snippet: 'x^{2}', title: 'Daraja (superskript)' },
  { label: 'a/b', snippet: '\\frac{a}{b}', title: 'Kasr ko‘rinishi' },
  { label: '√x', snippet: '\\sqrt{x}', title: 'Kvadrat ildiz' },
  { label: '→', snippet: ' -> ', title: 'Reaksiya yo‘nalishi' },
  { label: '⇌', snippet: ' <=> ', title: 'Qaytar reaksiya' },
  { label: 'Δ', snippet: '\\Delta', title: 'Delta belgisi' },
  { label: 'α', snippet: '\\alpha', title: 'Alfa' },
  { label: 'β', snippet: '\\beta', title: 'Beta' },
  { label: 'π', snippet: '\\pi', title: 'Pi' },
  { label: '±', snippet: '±', title: 'Plyus-minus' },
  { label: '°C', snippet: '°C', title: 'Selsiy daraja' },
];

const SYMBOL_REPLACEMENTS: Array<[RegExp, string]> = [
  [/<=>/g, '⇌'],
  [/->/g, '→'],
  [/\\rightarrow/g, '→'],
  [/\\rightleftharpoons/g, '⇌'],
  [/\\Delta/g, 'Δ'],
  [/\\alpha/g, 'α'],
  [/\\beta/g, 'β'],
  [/\\gamma/g, 'γ'],
  [/\\pi/g, 'π'],
  [/\\Omega/g, 'Ω'],
  [/\\mu/g, 'μ'],
  [/\\lambda/g, 'λ'],
  [/\\cdot/g, '·'],
  [/\\times/g, '×'],
  [/\\pm/g, '±'],
  [/\\leq/g, '≤'],
  [/\\geq/g, '≥'],
  [/\\neq/g, '≠'],
  [/\\approx/g, '≈'],
  [/\\infty/g, '∞'],
];

function replaceMathSymbols(text: string): string {
  let out = text;
  for (const [pattern, sym] of SYMBOL_REPLACEMENTS) {
    out = out.replace(pattern, sym);
  }
  return out;
}

function readBracedGroup(src: string, startIdx: number): { content: string; nextIdx: number } | null {
  if (src[startIdx] !== '{') return null;
  let depth = 0;
  for (let i = startIdx; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') {
      depth--;
      if (depth === 0) {
        return {
          content: src.slice(startIdx + 1, i),
          nextIdx: i + 1,
        };
      }
    }
  }
  return null;
}

function renderTokens(input: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  let buffer = '';
  let i = 0;
  let tokenCounter = 0;

  const flushBuffer = () => {
    if (buffer) {
      nodes.push(<React.Fragment key={`${keyPrefix}_t_${tokenCounter++}`}>{buffer}</React.Fragment>);
      buffer = '';
    }
  };

  while (i < input.length) {
    // \frac{num}{den}
    if (input.startsWith('\\frac', i)) {
      const afterCmd = i + 5;
      const numGroup = readBracedGroup(input, afterCmd);
      if (numGroup) {
        const denGroup = readBracedGroup(input, numGroup.nextIdx);
        if (denGroup) {
          flushBuffer();
          nodes.push(
            <span
              key={`${keyPrefix}_f_${tokenCounter++}`}
              className="inline-flex flex-col items-center align-middle mx-1 leading-none text-[0.9em]"
            >
              <span className="px-1 border-b border-current pb-0.5">
                {renderTokens(numGroup.content, `${keyPrefix}_fn_${tokenCounter}`)}
              </span>
              <span className="px-1 pt-0.5">
                {renderTokens(denGroup.content, `${keyPrefix}_fd_${tokenCounter}`)}
              </span>
            </span>
          );
          i = denGroup.nextIdx;
          continue;
        }
      }
    }

    // \sqrt{expr}
    if (input.startsWith('\\sqrt', i)) {
      const afterCmd = i + 5;
      const group = readBracedGroup(input, afterCmd);
      if (group) {
        flushBuffer();
        nodes.push(
          <span key={`${keyPrefix}_sq_${tokenCounter++}`} className="inline-flex items-baseline mx-0.5">
            <span aria-hidden="true" className="mr-0.5 font-normal">√</span>
            <span className="border-t border-current px-0.5">
              {renderTokens(group.content, `${keyPrefix}_sqr_${tokenCounter}`)}
            </span>
          </span>
        );
        i = group.nextIdx;
        continue;
      }
    }

    // Subscript _{...} or _x
    if (input[i] === '_' && i + 1 < input.length) {
      if (input[i + 1] === '{') {
        const group = readBracedGroup(input, i + 1);
        if (group) {
          flushBuffer();
          nodes.push(
            <sub key={`${keyPrefix}_sub_${tokenCounter++}`} className="text-[0.76em] leading-none">
              {renderTokens(group.content, `${keyPrefix}_subi_${tokenCounter}`)}
            </sub>
          );
          i = group.nextIdx;
          continue;
        }
      } else if (/[a-zA-Z0-9+\-]/.test(input[i + 1])) {
        flushBuffer();
        nodes.push(
          <sub key={`${keyPrefix}_subc_${tokenCounter++}`} className="text-[0.76em] leading-none">
            {input[i + 1]}
          </sub>
        );
        i += 2;
        continue;
      }
    }

    // Superscript ^{...} or ^x
    if (input[i] === '^' && i + 1 < input.length) {
      if (input[i + 1] === '{') {
        const group = readBracedGroup(input, i + 1);
        if (group) {
          flushBuffer();
          nodes.push(
            <sup key={`${keyPrefix}_sup_${tokenCounter++}`} className="text-[0.76em] leading-none">
              {renderTokens(group.content, `${keyPrefix}_supi_${tokenCounter}`)}
            </sup>
          );
          i = group.nextIdx;
          continue;
        }
      } else if (/[a-zA-Z0-9+\-]/.test(input[i + 1])) {
        flushBuffer();
        nodes.push(
          <sup key={`${keyPrefix}_supc_${tokenCounter++}`} className="text-[0.76em] leading-none">
            {input[i + 1]}
          </sup>
        );
        i += 2;
        continue;
      }
    }

    buffer += input[i];
    i += 1;
  }

  flushBuffer();
  return nodes;
}

interface ScientificFormulaProps {
  formula: string;
  className?: string;
}

export const ScientificFormula: React.FC<ScientificFormulaProps> = ({ formula, className = '' }) => {
  if (!formula || !formula.trim()) return null;
  const normalized = replaceMathSymbols(formula.trim());
  return (
    <span className={`inline-flex flex-wrap items-baseline gap-y-0.5 font-serif tracking-wide ${className}`}>
      {renderTokens(normalized, 'sci')}
    </span>
  );
};

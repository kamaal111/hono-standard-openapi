import type { RoutingPath } from './type-inference.ts';

export interface MixedSegment {
  readonly key: string;
  readonly names: readonly string[];
  readonly pattern: RegExp;
}

interface CompiledPath<P extends string> {
  readonly path: P;
  readonly mixedSegments: readonly MixedSegment[];
}

const PARAMETER = /\{([^{}]+)\}/g;
const PARAMETER_VALUE = String.raw`[^\x2f]+?`;

// A Hono constraint can contain slashes, quantifiers, escaped characters, and character classes.
const HONO_PARAMETER = /(^|\/):([^/{]+)(?:\{(?:\\.|\[(?:\\.|[^\]\\])*\]|\{[\d,]+\}|[^{}\\[])*\})?(?=\/|$)/gs;

export function toOpenAPIPath(path: string): string {
  return path.replaceAll(HONO_PARAMETER, '$1{$2}');
}

function escapeLiteral(literal: string): string {
  // Hex escapes also keep Hono's route parser from interpreting regex punctuation as route syntax.
  return literal.replaceAll(/[.*+?^${}()|[\]\\#@]/g, character => `\\x${character.charCodeAt(0).toString(16)}`);
}

export function compilePath<P extends string>(path: P): CompiledPath<RoutingPath<P>>;
export function compilePath(path: string): CompiledPath<string> {
  const segments = path.split('/');
  const mixedSegments: MixedSegment[] = [];

  const routingSegments = segments.map((segment, index) => {
    const parts = segment.split(PARAMETER);
    const [before, name, after] = parts;

    if (name === undefined) {
      return segment;
    }

    if (before === '' && after === '' && parts.length === 3) {
      return `:${name}`;
    }

    const literals = parts.filter((_, part) => part % 2 === 0).map(escapeLiteral);
    const names = parts.filter((_, part) => part % 2 === 1);

    const encodedSegment = segment
      .split('')
      .map(character => character.charCodeAt(0).toString(16))
      .join('_');

    const key = `__openapi_segment_${index}_${encodedSegment}`;
    const pattern = new RegExp(`^${literals.join(`(${PARAMETER_VALUE})`)}$`, 'g');

    mixedSegments.push({ key, names, pattern });

    return `:${key}{${literals.join(PARAMETER_VALUE)}}`;
  });

  return { path: routingSegments.join('/'), mixedSegments };
}

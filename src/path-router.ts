import type { Params, Result, Router } from 'hono/router';

import type { MixedSegment } from './path-template.ts';

type Capture = [name: string, value: string | undefined];

interface ExpandedSegment {
  readonly value: string;
  readonly parameters: readonly [name: string, value: string][];
}

function hasValue(capture: Capture): capture is [string, string] {
  return capture[1] !== undefined;
}

/** Expands raw segment captures before Hono constructs its request and decodes the parameters. */
export class PathTemplateRouter<Handler> implements Router<Handler> {
  readonly #segments = new Map<string, MixedSegment>();
  readonly #router: Router<Handler>;

  constructor(router: Router<Handler>) {
    this.#router = router;
  }

  get name(): string {
    return this.#router.name;
  }

  get mixedSegments(): Iterable<MixedSegment> {
    return this.#segments.values();
  }

  addSegments(segments: Iterable<MixedSegment>): void {
    for (const segment of segments) {
      this.#segments.set(segment.key, segment);
    }
  }

  add(method: string, path: string, handler: Handler): void {
    this.#router.add(method, path, handler);
  }

  match(method: string, path: string): Result<Handler> {
    const result = this.#router.match(method, path);

    if (this.#segments.size === 0 || !this.#hasMixedSegment(result[0])) {
      return result;
    }

    const expandedSegments = new Map<MixedSegment, ExpandedSegment>();

    if (result.length === 2) {
      const [matches, values] = result;

      return [
        matches.map(([handler, indices]) => {
          const captures = Object.entries(indices).map(([name, index]): Capture => [name, values[index]]);

          return [handler, this.#expand(captures, expandedSegments)];
        }),
      ];
    }

    return [result[0].map(([handler, params]) => [handler, this.#expand(Object.entries(params), expandedSegments)])];
  }

  #hasMixedSegment(matches: Result<Handler>[0]): boolean {
    for (const [, params] of matches) {
      for (const name of Object.keys(params)) {
        if (this.#segments.has(name)) {
          return true;
        }
      }
    }

    return false;
  }

  #expand(captures: Capture[], expandedSegments: Map<MixedSegment, ExpandedSegment>): Params {
    const native: [string, string][] = [];
    const partial: [string, string][] = [];

    for (const [name, value] of captures.filter(hasValue)) {
      const segment = this.#segments.get(name);

      if (segment === undefined) {
        native.push([name, value]);
        continue;
      }

      for (const parameter of this.#expandSegment(segment, value, expandedSegments)) {
        partial.push(parameter);
      }
    }

    return Object.fromEntries(native.concat(partial));
  }

  #expandSegment(
    segment: MixedSegment,
    value: string,
    expandedSegments: Map<MixedSegment, ExpandedSegment>,
  ): ExpandedSegment['parameters'] {
    const cached = expandedSegments.get(segment);

    if (cached?.value === value) {
      return cached.parameters;
    }

    const match = segment.pattern.exec(value);
    const captures = segment.names.map((name, index): Capture => [name, match?.[index + 1]]);
    const parameters = captures.filter(hasValue);

    expandedSegments.set(segment, { value, parameters });

    return parameters;
  }
}

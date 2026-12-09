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

    if (this.#segments.size === 0 || !result[0].some(([, params]) => this.#hasMixedSegment(params))) {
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

  #hasMixedSegment(params: Record<string, string | number>): boolean {
    return Object.keys(params).some(name => this.#segments.has(name));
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

    const captures: Capture[] = [];

    for (const match of value.matchAll(segment.pattern)) {
      for (const [index, parameter] of segment.names.entries()) {
        captures.push([parameter, match[index + 1]]);
      }
    }

    const parameters = captures.filter(hasValue);

    expandedSegments.set(segment, { value, parameters });

    return parameters;
  }
}

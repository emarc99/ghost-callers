/**
 * Pale GSM coverage contours drawn behind the right side of a stage: concentric ellipses
 * around a cell site, every other ring dashed. Decoration only: aria-hidden, never focusable,
 * never hit-testable, and inline so the stylesheet needs no url().
 */
const RINGS = [70, 128, 186, 244, 302, 360, 418, 476, 534] as const;

export function Contours() {
  return (
    <svg className="contours" viewBox="0 0 1200 1200" aria-hidden="true" focusable="false">
      <g transform="rotate(-14 600 600)">
        {RINGS.map((rx, index) => (
          <ellipse
            key={rx}
            className={index % 2 === 1 ? "contours__ring contours__ring--dashed" : "contours__ring"}
            cx="600"
            cy="600"
            rx={rx}
            ry={Math.round(rx * 0.64)}
            vectorEffect="non-scaling-stroke"
          />
        ))}
        <line className="contours__axis" x1="40" y1="600" x2="1160" y2="600" vectorEffect="non-scaling-stroke" />
        <line className="contours__axis" x1="600" y1="200" x2="600" y2="1000" vectorEffect="non-scaling-stroke" />
        <circle className="contours__site" cx="600" cy="600" r="5" />
      </g>
    </svg>
  );
}

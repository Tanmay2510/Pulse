import { Line, LineChart, ResponsiveContainer, Tooltip, YAxis } from "recharts";
import { describeRange, type WeatherReading } from "./weather";

/**
 * Three tiny line charts ("sparklines") for the last 48 hours: temperature, wind gusts, air quality.
 * Hover or tap for the exact value and time. Loaded only when a place card shows weather
 * (charting code is big). Each chart is also described in words for screen readers.
 */
export default function WeatherCharts({ readings }: { readings: WeatherReading[] }) {
  const data = readings.map((r) => ({ t: Date.parse(r.time), temp: r.temperatureC, gust: r.gustKmh, aqi: r.usAqi }));
  const aqiValues = readings.flatMap((r) => (r.usAqi === null ? [] : [r.usAqi]));
  return (
    <div className="grid grid-cols-3 gap-2">
      <Spark label="Temperature" unit="°C" color="#f97316" dataKey="temp" data={data} values={readings.map((r) => r.temperatureC)} />
      <Spark label="Wind gusts" unit="km/h" color="#38bdf8" dataKey="gust" data={data} values={readings.map((r) => r.gustKmh)} />
      <Spark label="Air quality" unit="AQI" color="#a3e635" dataKey="aqi" data={data} values={aqiValues} />
    </div>
  );
}

function Spark(props: {
  label: string;
  unit: string;
  color: string;
  dataKey: "temp" | "gust" | "aqi";
  data: Array<{ t: number; temp: number; gust: number; aqi: number | null }>;
  values: number[];
}) {
  const description = `${props.label} over the last 48 hours: ${describeRange(props.values, props.unit)}`;
  return (
    <figure className="min-w-0 rounded-lg bg-surface-2/60 px-2 pt-1.5 pb-1">
      <figcaption className="truncate text-[11px] text-muted">{props.label}</figcaption>
      <div role="img" aria-label={description} className="h-10">
        {props.values.length < 2 ? (
          <p className="pt-2 text-[11px] text-muted">Not enough data yet</p>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={props.data} margin={{ top: 4, right: 2, bottom: 2, left: 2 }}>
              <YAxis hide domain={["dataMin - 1", "dataMax + 1"]} />
              <Tooltip
                cursor={{ stroke: "currentColor", strokeOpacity: 0.2 }}
                // Match the app's light/dark theme so the text is always readable.
                contentStyle={{
                  fontSize: 12,
                  padding: "4px 8px",
                  borderRadius: 8,
                  background: "var(--color-surface)",
                  border: "1px solid var(--color-border)",
                  color: "var(--color-fg)",
                }}
                labelStyle={{ color: "var(--color-fg)", fontWeight: 600 }}
                itemStyle={{ color: props.color }}
                labelFormatter={(_label, payload) => {
                  const t = (payload?.[0]?.payload as { t?: number } | undefined)?.t;
                  return t ? new Intl.DateTimeFormat(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" }).format(t) : "";
                }}
                formatter={(value) => [`${Math.round(Number(value) * 10) / 10} ${props.unit}`, props.label]}
              />
              <Line
                type="monotone"
                dataKey={props.dataKey}
                stroke={props.color}
                strokeWidth={2}
                dot={false}
                connectNulls
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        )}
      </div>
    </figure>
  );
}

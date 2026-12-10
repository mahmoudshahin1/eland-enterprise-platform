import React, { useMemo } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { V2InquiryDto } from '../../services/v2InquiryConfigurationApiService';

function monthKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function monthLabel(date: Date): string {
  return date.toLocaleDateString('en-GB', { month: 'short' });
}

export function buildTrend(inquiries: V2InquiryDto[]): Array<{ month: string; count: number }> {
  const now = new Date();
  const buckets = new Map<string, { month: string; count: number; order: number }>();
  for (let i = 7; i >= 0; i -= 1) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    buckets.set(monthKey(d), { month: monthLabel(d), count: 0, order: 7 - i });
  }
  for (const inquiry of inquiries) {
    const raw = inquiry.inquiryDate || inquiry.createdAt;
    if (!raw) continue;
    const date = new Date(raw);
    if (Number.isNaN(date.getTime())) continue;
    const key = monthKey(new Date(date.getFullYear(), date.getMonth(), 1));
    const bucket = buckets.get(key);
    if (bucket) bucket.count += 1;
  }
  return [...buckets.values()].sort((a, b) => a.order - b.order).map(({ month, count }) => ({ month, count }));
}

type CustomerHomeInquiryTrendProps = {
  inquiries: V2InquiryDto[];
  loading?: boolean;
};

export function CustomerHomeInquiryTrend({ inquiries, loading }: CustomerHomeInquiryTrendProps) {
  const data = useMemo(() => buildTrend(inquiries), [inquiries]);

  // Derive dynamic Y-axis maximum from data
  const maxCount = useMemo(() => {
    const highest = Math.max(...data.map((d) => d.count), 0);
    if (highest === 0) return 28;
    return Math.ceil(highest / 7) * 7;
  }, [data]);

  return (
    <section className="bg-white rounded-none border border-slate-200/80 p-4 flex flex-col justify-between h-full min-w-0">
      <div className="flex items-center justify-between gap-3 mb-3">
        <h2 className="eq-h2">Inquiry Trend</h2>
        <span className="inline-flex items-center bg-brand-50 px-3 py-1 text-xs font-semibold text-brand-700">
          Last 8 Months
        </span>
      </div>

      {loading ? (
        <div className="flex flex-1 items-center justify-center py-16">
          <p className="text-sm text-slate-400">Loading trend…</p>
        </div>
      ) : (
        <div className="flex-1 w-full min-w-0 min-h-[180px]">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data} margin={{ top: 16, right: 12, left: -20, bottom: 0 }}>
              <defs>
                <linearGradient id="customerInquiryTrendFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#0050a2" stopOpacity={0.32} />
                  <stop offset="70%" stopColor="#3373b5" stopOpacity={0.08} />
                  <stop offset="100%" stopColor="#3373b5" stopOpacity={0.0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#F1F5F9" vertical={false} />
              <XAxis
                dataKey="month"
                tick={{ fontSize: 11, fill: '#64748B', fontWeight: 500 }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                domain={[0, maxCount]}
                allowDecimals={false}
                tick={{ fontSize: 11, fill: '#6c8db0' }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip
                contentStyle={{
                  fontSize: 12,
                  borderRadius: 12,
                  border: '1px solid #ccdcec',
                  boxShadow: '0 4px 12px rgba(0,0,0,0.06)',
                  padding: '8px 12px',
                }}
                formatter={(value) => [value ?? 0, 'Inquiries']}
              />
              <Area
                type="monotone"
                dataKey="count"
                stroke="#0050a2"
                strokeWidth={2}
                fill="url(#customerInquiryTrendFill)"
                dot={{ r: 2.5, fill: '#0050a2', stroke: '#FFFFFF', strokeWidth: 1.5 }}
                activeDot={{ r: 6, fill: '#0050a2', stroke: '#FFFFFF', strokeWidth: 2.5 }}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
    </section>
  );
}

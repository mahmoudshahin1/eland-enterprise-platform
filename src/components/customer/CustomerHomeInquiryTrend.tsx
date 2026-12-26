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
import { Badge } from '../ui/Badge';
import { Card } from '../ui/Card';
import { LoadingState } from '../ui/LoadingState';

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
    <Card title="Inquiry Trend" action={<Badge>Last 8 Months</Badge>}>
      {loading ? (
        <LoadingState inline text="Loading trend…" className="justify-center py-16" />
      ) : (
        <div className="h-[220px] w-full min-w-0">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data} margin={{ top: 16, right: 12, left: -20, bottom: 0 }}>
              <defs>
                <linearGradient id="customerInquiryTrendFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--color-brand-500)" stopOpacity={0.32} />
                  <stop offset="70%" stopColor="var(--color-brand-500)" stopOpacity={0.08} />
                  <stop offset="100%" stopColor="var(--color-brand-500)" stopOpacity={0.0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--color-line)" vertical={false} />
              <XAxis
                dataKey="month"
                tick={{ fontSize: 12, fill: 'var(--color-muted)' }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                domain={[0, maxCount]}
                allowDecimals={false}
                tick={{ fontSize: 12, fill: 'var(--color-muted)' }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip
                contentStyle={{
                  fontSize: 12,
                  borderRadius: 12,
                  border: '1px solid var(--color-line)',
                  boxShadow: '0 4px 12px rgba(0,0,0,0.06)',
                  padding: '8px 12px',
                }}
                formatter={(value) => [value ?? 0, 'Inquiries']}
              />
              <Area
                type="monotone"
                dataKey="count"
                stroke="var(--color-brand-500)"
                strokeWidth={2}
                fill="url(#customerInquiryTrendFill)"
                dot={{ r: 2.5, fill: 'var(--color-brand-500)', stroke: '#FFFFFF', strokeWidth: 1.5 }}
                activeDot={{ r: 6, fill: 'var(--color-brand-500)', stroke: '#FFFFFF', strokeWidth: 2.5 }}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
    </Card>
  );
}

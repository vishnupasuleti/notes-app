import { aiStatus } from '@/lib/ai-server';

export const dynamic = 'force-dynamic';

export async function GET() {
  return Response.json(await aiStatus());
}

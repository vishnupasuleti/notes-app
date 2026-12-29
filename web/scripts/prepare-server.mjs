// Next.js leaves these out of its standalone server.
import { cpSync } from 'node:fs';

cpSync('.next/static', '.next/standalone/.next/static', { recursive: true });
cpSync('scripts/run_qwen.sh', '.next/standalone/scripts/run_qwen.sh');
cpSync('scripts/run_with_app.sh', '.next/standalone/scripts/run_with_app.sh');
cpSync('public', '.next/standalone/public', { recursive: true });

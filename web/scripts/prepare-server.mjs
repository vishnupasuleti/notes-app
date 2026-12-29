// Next.js leaves these two folders out of its standalone server.
import { cpSync } from 'node:fs';

cpSync('.next/static', '.next/standalone/.next/static', { recursive: true });
cpSync('public', '.next/standalone/public', { recursive: true });

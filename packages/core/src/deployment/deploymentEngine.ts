/**
 * Deployment Engine — Automated Deployment Configuration Generator
 *
 * Generates deployment configurations for detected project types:
 *   - Vercel (Next.js, Vite, static)
 *   - Docker (any project)
 *   - Railway (Node.js, Python)
 *   - GitHub Actions (CI/CD)
 *
 * Does NOT deploy directly — generates config files that the executor writes.
 */
import { ModelRouter } from '../providers/router';
import { LLMResponse } from '../providers/types';

export interface DeploymentConfig {
    platform: 'vercel' | 'docker' | 'railway' | 'github-actions' | 'netlify';
    files: Map<string, string>;
    requiredEnvVars: string[];
    setupSteps: string[];
    estimatedCost: string;
}

interface ProjectInfo {
    type: string;
    framework: string;
    hasDatabase: boolean;
    haAuth: boolean;
    entryPoint?: string;
}

const DEPLOYMENT_PROMPT = `You are a DEPLOYMENT ENGINEER. Generate deployment configurations for the given project.

Return configuration files in this EXACT format:

## PLATFORM
<vercel|docker|railway|github-actions|netlify>

## FILES

[path/to/config-file]
<complete file content>

## REQUIRED_ENV_VARS
- VAR_NAME: description

## SETUP_STEPS
1. <step>
2. <step>

## ESTIMATED_COST
<cost estimate per month>`;

export class DeploymentEngine {
    constructor(private router: ModelRouter) {}

    /**
     * Generate deployment config for a project.
     */
    async generateConfig(
        projectInfo: ProjectInfo,
        platform: DeploymentConfig['platform'],
        projectFiles?: Map<string, string>,
    ): Promise<DeploymentConfig> {
        // For common patterns, generate directly without LLM
        const staticConfig = this.generateStaticConfig(projectInfo, platform);
        if (staticConfig) { return staticConfig; }

        // For complex cases, ask the LLM
        return this.generateWithLLM(projectInfo, platform, projectFiles);
    }

    /**
     * Auto-detect the best deployment platform for a project.
     */
    detectPlatform(projectInfo: ProjectInfo): DeploymentConfig['platform'] {
        if (projectInfo.framework === 'nextjs') { return 'vercel'; }
        if (projectInfo.framework === 'vite' && !projectInfo.hasDatabase) { return 'vercel'; }
        if (projectInfo.hasDatabase) { return 'railway'; }
        if (projectInfo.type === 'python') { return 'railway'; }
        return 'docker'; // Fallback to Docker for anything
    }

    /**
     * Generate common deployment configs without LLM.
     */
    private generateStaticConfig(info: ProjectInfo, platform: DeploymentConfig['platform']): DeploymentConfig | null {
        const files = new Map<string, string>();

        if (platform === 'docker') {
            const dockerfile = this.generateDockerfile(info);
            const dockerignore = this.generateDockerignore();
            const compose = this.generateDockerCompose(info);

            files.set('Dockerfile', dockerfile);
            files.set('.dockerignore', dockerignore);
            if (info.hasDatabase) {
                files.set('docker-compose.yml', compose);
            }

            return {
                platform: 'docker',
                files,
                requiredEnvVars: info.hasDatabase ? ['DATABASE_URL', 'NODE_ENV'] : ['NODE_ENV'],
                setupSteps: [
                    'docker build -t myapp .',
                    info.hasDatabase ? 'docker-compose up -d' : 'docker run -p 3000:3000 myapp',
                ],
                estimatedCost: 'Varies by hosting ($5-20/month on Railway/Fly.io)',
            };
        }

        if (platform === 'vercel') {
            files.set('vercel.json', JSON.stringify({
                framework: info.framework === 'nextjs' ? 'nextjs' : undefined,
                buildCommand: 'npm run build',
                outputDirectory: info.framework === 'vite' ? 'dist' : undefined,
            }, null, 2));

            return {
                platform: 'vercel',
                files,
                requiredEnvVars: ['NODE_ENV'],
                setupSteps: [
                    'npm i -g vercel',
                    'vercel login',
                    'vercel --prod',
                ],
                estimatedCost: 'Free tier available, Pro starts at $20/month',
            };
        }

        if (platform === 'github-actions') {
            files.set('.github/workflows/ci.yml', this.generateGitHubActionsCI(info));

            return {
                platform: 'github-actions',
                files,
                requiredEnvVars: [],
                setupSteps: [
                    'Commit .github/workflows/ci.yml to your repository',
                    'Push to main branch to trigger the workflow',
                ],
                estimatedCost: 'Free for public repos, 2000 minutes/month for private',
            };
        }

        return null; // Let LLM handle other platforms
    }

    private generateDockerfile(info: ProjectInfo): string {
        if (info.type === 'python') {
            return `FROM python:3.12-slim

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

EXPOSE 8000

CMD ["python", "-m", "uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
`;
        }

        return `FROM node:20-alpine AS base

# Install dependencies
FROM base AS deps
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci --only=production

# Build
FROM base AS builder
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci
COPY . .
RUN npm run build

# Production
FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production

RUN addgroup --system --gid 1001 nodejs
RUN adduser --system --uid 1001 appuser

COPY --from=deps /app/node_modules ./node_modules
COPY --from=builder /app/${info.framework === 'nextjs' ? '.next ./.next' : 'dist ./dist'}
COPY --from=builder /app/package.json ./package.json

USER appuser
EXPOSE 3000

CMD ["node", "${info.framework === 'nextjs' ? 'node_modules/.bin/next start' : 'dist/index.js'}"]
`;
    }

    private generateDockerignore(): string {
        return `node_modules
.next
dist
out
.git
.env
.env.local
*.md
.vscode
.idea
coverage
`;
    }

    private generateDockerCompose(info: ProjectInfo): string {
        return `version: '3.8'

services:
  app:
    build: .
    ports:
      - "3000:3000"
    environment:
      - DATABASE_URL=postgresql://postgres:postgres@db:5432/myapp
      - NODE_ENV=production
    depends_on:
      db:
        condition: service_healthy

  db:
    image: postgres:16-alpine
    environment:
      POSTGRES_USER: postgres
      POSTGRES_PASSWORD: postgres
      POSTGRES_DB: myapp
    ports:
      - "5432:5432"
    volumes:
      - pgdata:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U postgres"]
      interval: 5s
      timeout: 5s
      retries: 5

volumes:
  pgdata:
`;
    }

    private generateGitHubActionsCI(info: ProjectInfo): string {
        return `name: CI

on:
  push:
    branches: [main]
  pull_request:
    branches: [main]

jobs:
  build:
    runs-on: ubuntu-latest

    steps:
      - uses: actions/checkout@v4

      - name: Setup Node.js
        uses: actions/setup-node@v4
        with:
          node-version: '20'
          cache: 'npm'

      - name: Install dependencies
        run: npm ci

      - name: Type check
        run: npx tsc --noEmit

      - name: Lint
        run: npm run lint --if-present

      - name: Test
        run: npm test --if-present

      - name: Build
        run: npm run build
`;
    }

    private async generateWithLLM(
        info: ProjectInfo,
        platform: DeploymentConfig['platform'],
        projectFiles?: Map<string, string>,
    ): Promise<DeploymentConfig> {
        const fileContext = projectFiles
            ? Array.from(projectFiles.entries())
                .filter(([p]) => p.includes('package.json') || p.includes('config'))
                .map(([p, c]) => `[${p}]\n${c.substring(0, 500)}`)
                .join('\n\n')
            : '';

        const prompt = `${DEPLOYMENT_PROMPT}

Project Type: ${info.type}
Framework: ${info.framework}
Has Database: ${info.hasDatabase}
Has Auth: ${info.haAuth}
Target Platform: ${platform}

${fileContext ? 'Project Files:\n' + fileContext : ''}

Generate the deployment configuration.`;

        try {
            const response: LLMResponse = await this.router.send(
                [{ role: 'user', content: prompt }],
                'coder',
                { maxTokens: 4096 },
            );

            return this.parseDeploymentConfig(response.text, platform);
        } catch {
            // Fallback to Docker if LLM fails
            return this.generateStaticConfig(info, 'docker')!;
        }
    }

    private parseDeploymentConfig(text: string, defaultPlatform: DeploymentConfig['platform']): DeploymentConfig {
        const files = new Map<string, string>();
        const requiredEnvVars: string[] = [];
        const setupSteps: string[] = [];

        // Parse platform
        let platform: DeploymentConfig['platform'] = defaultPlatform;
        const platformMatch = text.match(/## PLATFORM\s*\n\s*(\S+)/i);
        if (platformMatch) {
            const p = platformMatch[1].toLowerCase();
            if (['vercel', 'docker', 'railway', 'github-actions', 'netlify'].includes(p)) {
                platform = p as DeploymentConfig['platform'];
            }
        }

        // Parse files (reuse executor's pattern)
        const fileRegex = /\[([^\]]+)\]\n([\s\S]*?)(?=\n\[|\n## |$)/g;
        let match: RegExpExecArray | null;
        while ((match = fileRegex.exec(text)) !== null) {
            files.set(match[1].trim(), match[2].trim());
        }

        // Parse env vars
        const envSection = text.match(/## REQUIRED_ENV_VARS\n([\s\S]*?)(?=\n## |$)/i);
        if (envSection) {
            envSection[1].split('\n')
                .filter(l => l.trim().startsWith('-'))
                .forEach(l => requiredEnvVars.push(l.replace(/^[-*]\s*/, '').trim()));
        }

        // Parse setup steps
        const setupSection = text.match(/## SETUP_STEPS\n([\s\S]*?)(?=\n## |$)/i);
        if (setupSection) {
            setupSection[1].split('\n')
                .filter(l => /^\d+\./.test(l.trim()))
                .forEach(l => setupSteps.push(l.replace(/^\d+\.\s*/, '').trim()));
        }

        // Parse cost
        let estimatedCost = 'Unknown';
        const costMatch = text.match(/## ESTIMATED_COST\s*\n\s*(.+)/i);
        if (costMatch) { estimatedCost = costMatch[1].trim(); }

        return { platform, files, requiredEnvVars, setupSteps, estimatedCost };
    }
}

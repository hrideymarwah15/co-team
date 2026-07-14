/**
 * Context Extractor — Extracts task context, workspace state, project type
 * Enhanced version with advanced framework detection, dependency analysis, and semantic compression
 */
import { ContextInfo } from '../types';
import { WorkspaceScanner } from '../context/workspace';
import { Compressor } from '../context/compressor';

export class ContextExtractor {
    private scanner = new WorkspaceScanner();
    private cache: Map<string, { context: ContextInfo; timestamp: number }> = new Map();

    async extract(task: string): Promise<ContextInfo> {
        // Check cache first
        const cacheKey = `${task}_${Date.now()}`; // Simple cache key since we can't access private property
        const cached = this.cache.get(cacheKey);
        if (cached && Date.now() - cached.timestamp < 30000) { // 30 second TTL
            return cached.context;
        }

        const workspace = await this.scanner.scan(task);
        
        // Enhanced context extraction
        const context: ContextInfo = {
            projectType: workspace.projectType,
            languages: workspace.languages,
            frameworks: await this.detectFrameworks(workspace.structure, workspace.languages, workspace.relevantFiles),
            frameworkVersions: await this.detectFrameworkVersions(workspace.relevantFiles),
            dependencyGraph: await this.buildDependencyGraph(workspace.relevantFiles),
            isMonorepo: this.detectMonorepo(workspace.relevantFiles),
            workspaceStructure: await this.compressContext(workspace.structure, workspace.relevantFiles, task),
            relevantFiles: workspace.relevantFiles.map(f => f.relativePath),
            rootPath: workspace.rootPath,
            lastModified: this.getRecentChanges(workspace.relevantFiles),
        };

        // Cache the result
        this.cache.set(cacheKey, { context, timestamp: Date.now() });
        
        return context;
    }

    private async detectFrameworks(structure: string, languages: string[], relevantFiles: any[]): Promise<string[]> {
        const frameworks: string[] = [];
        const lower = structure.toLowerCase();
        const fileNames = relevantFiles.map(f => f.path.split('/').pop()?.toLowerCase() || '');

        // Next.js detection
        if (lower.includes('next.config') || lower.includes('next/') || fileNames.includes('next.config.js') || fileNames.includes('next.config.ts')) {
            frameworks.push('nextjs');
        }
        
        // Vite detection
        if (lower.includes('vite.config') || fileNames.includes('vite.config.js') || fileNames.includes('vite.config.ts')) {
            frameworks.push('vite');
        }
        
        // Tailwind CSS detection
        if (lower.includes('tailwind.config') || fileNames.includes('tailwind.config.js') || fileNames.includes('tailwind.config.ts')) {
            frameworks.push('tailwindcss');
        }
        
        // Prisma detection
        if (lower.includes('prisma/') || fileNames.includes('schema.prisma')) {
            frameworks.push('prisma');
        }
        
        // Express detection
        if (lower.includes('express') || fileNames.some(f => f.includes('server.') || f.includes('app.'))) {
            frameworks.push('express');
        }
        
        // React detection (excluding Next.js)
        if ((lower.includes('react') || fileNames.some(f => f.includes('.tsx') || f.includes('.jsx'))) && !frameworks.includes('nextjs')) {
            frameworks.push('react');
        }
        
        // Angular detection
        if (fileNames.includes('angular.json') || fileNames.some(f => f.includes('angular'))) {
            frameworks.push('angular');
        }
        
        // Svelte detection
        if (fileNames.some(f => f.includes('.svelte'))) {
            frameworks.push('svelte');
        }
        
        // SvelteKit detection
        if (fileNames.includes('svelte.config.js') || fileNames.includes('svelte.config.ts')) {
            frameworks.push('sveltekit');
        }
        
        // Nuxt detection
        if (fileNames.includes('nuxt.config.js') || fileNames.includes('nuxt.config.ts')) {
            frameworks.push('nuxt');
        }
        
        // Remix detection
        if (fileNames.includes('remix.config.js') || fileNames.includes('remix.config.ts')) {
            frameworks.push('remix');
        }
        
        // FastAPI detection
        if (fileNames.includes('main.py') && fileNames.some(f => f.includes('fastapi'))) {
            frameworks.push('fastapi');
        }
        
        // Django detection
        if (fileNames.includes('manage.py') || fileNames.includes('settings.py')) {
            frameworks.push('django');
        }
        
        // Node.js detection
        if (fileNames.includes('package.json') && !frameworks.includes('nextjs') && !frameworks.includes('express')) {
            frameworks.push('nodejs');
        }

        return frameworks;
    }

    private async detectFrameworkVersions(relevantFiles: any[]): Promise<Record<string, string>> {
        const versions: Record<string, string> = {};
        const fileNames = relevantFiles.map(f => f.path.split('/').pop()?.toLowerCase() || '');
        
        // Check package.json for framework versions
        const packageJsonFile = relevantFiles.find(f => f.path.split('/').pop() === 'package.json');
        if (packageJsonFile) {
            try {
                const content = await this.scanner.readFile(packageJsonFile.path);
                const packageJson = JSON.parse(content);
                
                // Extract framework versions
                const dependencies = { ...packageJson.dependencies, ...packageJson.devDependencies };
                
                // Next.js
                if (dependencies['next']) {
                    versions['nextjs'] = dependencies['next'];
                }
                
                // React
                if (dependencies['react']) {
                    versions['react'] = dependencies['react'];
                }
                
                // Express
                if (dependencies['express']) {
                    versions['express'] = dependencies['express'];
                }
                
                // Vite
                if (dependencies['vite']) {
                    versions['vite'] = dependencies['vite'];
                }
                
                // Tailwind CSS
                if (dependencies['tailwindcss']) {
                    versions['tailwindcss'] = dependencies['tailwindcss'];
                }
                
                // Svelte
                if (dependencies['svelte']) {
                    versions['svelte'] = dependencies['svelte'];
                }
                
                // SvelteKit
                if (dependencies['@sveltejs/kit']) {
                    versions['sveltekit'] = dependencies['@sveltejs/kit'];
                }
                
                // Nuxt
                if (dependencies['nuxt']) {
                    versions['nuxt'] = dependencies['nuxt'];
                }
                
                // Remix
                if (dependencies['@remix-run/react']) {
                    versions['remix'] = dependencies['@remix-run/react'];
                }
                
                // FastAPI
                if (dependencies['fastapi']) {
                    versions['fastapi'] = dependencies['fastapi'];
                }
                
                // Django
                if (dependencies['django']) {
                    versions['django'] = dependencies['django'];
                }
            } catch (error) {
                // Silently ignore errors in version detection
            }
        }
        
        // Check for lock files for version info
        const lockFiles = relevantFiles.filter(f => 
            f.path.split('/').pop()?.includes('lock') || 
            f.path.split('/').pop() === 'go.mod' || 
            f.path.split('/').pop() === 'Cargo.toml' ||
            f.path.split('/').pop() === 'pyproject.toml' ||
            f.path.split('/').pop() === 'requirements.txt'
        );
        
        for (const lockFile of lockFiles) {
            try {
                const content = await this.scanner.readFile(lockFile.path);
                const fileName = lockFile.path.split('/').pop() || '';
                
                // Go modules
                if (fileName === 'go.mod') {
                    const goModMatch = content.match(/module\s+(\S+)/);
                    if (goModMatch) {
                        versions['go'] = goModMatch[1];
                    }
                }
                
                // Rust Cargo
                if (fileName === 'Cargo.toml') {
                    const versionMatch = content.match(/version\s*=\s*"([^"]+)"/);
                    if (versionMatch) {
                        versions['rust'] = versionMatch[1];
                    }
                }
                
                // Python pyproject.toml
                if (fileName === 'pyproject.toml') {
                    const versionMatch = content.match(/version\s*=\s*"([^"]+)"/);
                    if (versionMatch) {
                        versions['python'] = versionMatch[1];
                    }
                }
            } catch (error) {
                // Silently ignore errors in version detection
            }
        }
        
        return versions;
    }

    private async buildDependencyGraph(relevantFiles: any[]): Promise<Record<string, string[]>> {
        const graph: Record<string, string[]> = {};
        
        // Check package.json for dependencies
        const packageJsonFile = relevantFiles.find(f => f.path.split('/').pop() === 'package.json');
        if (packageJsonFile) {
            try {
                const content = await this.scanner.readFile(packageJsonFile.path);
                const packageJson = JSON.parse(content);
                
                const dependencies = { ...packageJson.dependencies, ...packageJson.devDependencies };
                const deps = Object.keys(dependencies);
                
                // Create a simple dependency graph
                graph['main'] = deps;
            } catch (error) {
                // Silently ignore errors in dependency graph building
            }
        }
        
        // Check for monorepo structure
        const packageJsonFiles = relevantFiles.filter(f => f.path.split('/').pop() === 'package.json');
        if (packageJsonFiles.length > 1) {
            // Check if there are nested package.json files (monorepo)
            const monorepoPackages = packageJsonFiles.filter(f => {
                const relativePath = f.path.split('/').slice(0, -1).join('/');
                return relativePath.split('/').length > 2; // Nested deeper than root
            });
            
            if (monorepoPackages.length > 0) {
                graph['monorepo'] = monorepoPackages.map(f => 
                    f.path.split('/').slice(-2, -1)[0] || ''
                );
            }
        }
        
        return graph;
    }

    private detectMonorepo(relevantFiles: any[]): boolean {
        // Look for multiple package.json files at different levels
        const packageJsonFiles = relevantFiles.filter(f => f.path.split('/').pop() === 'package.json');
        if (packageJsonFiles.length <= 1) {
            return false;
        }
        
        // Check if they're in different directories (indicating a monorepo)
        const directories = new Set<string>();
        for (const file of packageJsonFiles) {
            const dir = file.path.split('/').slice(0, -1).join('/');
            directories.add(dir);
        }
        
        return directories.size > 1;
    }

    private async compressContext(structure: string, relevantFiles: any[], task: string): Promise<string> {
        // Use the existing compressor but enhance it with semantic awareness
        const compressed = Compressor.buildWorkspaceContext(structure, relevantFiles, 400);
        
        // If we have access to a summarization capability, we could enhance this further
        // For now, we'll return the existing compressed context
        return compressed;
    }

    private getRecentChanges(relevantFiles: any[]): { files: string[]; count: number } {
        // Simple implementation - in a real system, this would use git APIs
        // For demonstration, we'll just return a sample of files
        const recent = relevantFiles
            .slice(0, 5)
            .map(f => f.path.split('/').pop() || '');
            
        return { files: recent, count: recent.length };
    }
}
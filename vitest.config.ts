import { defineConfig } from 'vitest/config';
import * as path from 'path';

export default defineConfig({
    resolve: {
        alias: {
            // Mock vscode module for unit tests (never used at runtime since we mock all VS Code dependencies)
            vscode: path.resolve(__dirname, 'src/__tests__/__mocks__/vscode.ts'),
        },
    },
    test: {
        include: ['src/__tests__/**/*.test.ts'],
        environment: 'node',
    },
});
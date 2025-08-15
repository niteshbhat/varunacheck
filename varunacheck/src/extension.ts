import * as vscode from 'vscode';
import { pipeline, Text2TextGenerationPipeline } from '@xenova/transformers';

// Interface for suggestion objects from T5
interface Suggestion {
  line?: number;
  start?: number;
  end?: number;
  severity: string;
  message: string;
  replacement?: string;
}

// Interface for API response
interface ApiResponse {
  generated_text: string;
}

// Extend Diagnostic to include replacement
interface VarunaCheckDiagnostic extends vscode.Diagnostic {
  replacement?: string;
}

let generator: Text2TextGenerationPipeline | null = null;
let isLoading = false;
const diagnosticCollection = vscode.languages.createDiagnosticCollection('varunacheck');

export async function activate(context: vscode.ExtensionContext) {
  const config = vscode.workspace.getConfiguration('varunacheck');
  if (!config.get<boolean>('enabled', true)) {
    return;
  }

  const apiEndpoint = config.get<string>('apiEndpoint', '');
  const apiKey = config.get<string>('apiKey', '');
  const useApi = apiEndpoint && apiKey;
  const customGuidelines = config.get<string[]>('customGuidelines', []);

  async function loadModelIfNeeded() {
    if (isLoading || generator) return;
    isLoading = true;
    try {
      if (!useApi) {
        generator = await pipeline('text2text-generation', 'Salesforce/codet5-small') as Text2TextGenerationPipeline | null;
        vscode.window.showInformationMessage('T5 local model loaded.');
      }
    } catch (error) {
      vscode.window.showErrorMessage(`Failed to load T5 model: ${(error as Error).message}`);
    } finally {
      isLoading = false;
    }
  }

  const disposable = vscode.workspace.onDidSaveTextDocument(async (document) => {
    if (!config.get<boolean>('enabled', true) || (document.languageId !== 'python' && document.languageId !== 'apex')) {
      return;
    }

    await loadModelIfNeeded();

    const code = document.getText();
    const language = document.languageId;
    const prompt = buildPrompt(language, code, customGuidelines);

    await vscode.window.withProgress({
      location: vscode.ProgressLocation.Notification,
      title: 'VarunaCheck: Analyzing code...',
      cancellable: false
    }, async () => {
      try {
        let outputText: string;
        if (useApi) {
          outputText = await callApi(apiEndpoint, apiKey, prompt);
        } else if (generator) {
          const output = await generator(prompt, { max_new_tokens: 512 }) as { generated_text: string }[];
          outputText = output[0]?.generated_text ?? '';
          if (!outputText) {
            throw new Error('No generated text returned from model.');
          }
        } else {
          throw new Error('Model not loaded.');
        }

        const suggestions = parseSuggestions(outputText);

        const diagnostics: VarunaCheckDiagnostic[] = [];
        for (const sug of suggestions) {
          const severity = mapSeverity(sug.severity);
          const range = new vscode.Range(
            new vscode.Position((sug.line || 1) - 1, sug.start || 0),
            new vscode.Position((sug.line || 1) - 1, sug.end || document.lineAt((sug.line || 1) - 1).text.length)
          );
          const diag: VarunaCheckDiagnostic = new vscode.Diagnostic(range, sug.message, severity);
          diag.source = 'VarunaCheck';
          if (sug.replacement) {
            diag.replacement = sug.replacement;
          }
          diagnostics.push(diag);
        }

        diagnosticCollection.set(document.uri, diagnostics);
      } catch (error) {
        vscode.window.showErrorMessage(`Error: ${(error as Error).message}`);
        if (useApi) {
          vscode.window.showWarningMessage('API failed; falling back to local if available.');
        }
      }
    });
  });

  context.subscriptions.push(disposable);

  const codeActionsProvider = vscode.languages.registerCodeActionsProvider(
    ['python', 'apex'],
    {
      provideCodeActions(document, _range, context) {
        const actions: vscode.CodeAction[] = [];
        for (const diag of context.diagnostics) {
          if (diag.source === 'VarunaCheck' && (diag as VarunaCheckDiagnostic).replacement) {
            const action = new vscode.CodeAction(`Auto-correct: ${diag.message}`, vscode.CodeActionKind.QuickFix);
            action.edit = new vscode.WorkspaceEdit();
            action.edit.replace(document.uri, diag.range, (diag as VarunaCheckDiagnostic).replacement!);
            action.diagnostics = [diag];
            action.isPreferred = true;
            actions.push(action);
          }
        }
        return actions;
      }
    }
  );

  context.subscriptions.push(codeActionsProvider);

  context.subscriptions.push(vscode.workspace.onDidCloseTextDocument((doc) => {
    diagnosticCollection.delete(doc.uri);
  }));

  context.subscriptions.push(vscode.workspace.onDidChangeConfiguration((e) => {
    if (e.affectsConfiguration('varunacheck')) {
      vscode.commands.executeCommand('workbench.action.reloadWindow');
    }
  }));
}

async function callApi(endpoint: string, key: string, prompt: string): Promise<string> {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${key}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      inputs: prompt,
      parameters: { max_new_tokens: 512 }
    })
  });

  if (!response.ok) {
    throw new Error(`API error: ${response.statusText}`);
  }

  const data = await response.json() as ApiResponse[];
  return data[0].generated_text;
}

function buildPrompt(language: string, code: string, customGuidelines: string[]): string {
  let bestPractices = '';

  if (language === 'python') {
    bestPractices = `
- Use 4 spaces for indentation.
- Limit lines to 79 characters.
- Use lowercase_with_underscores for functions and variables.
- Imports at top: standard, third-party, local.
- Use meaningful names, add docstrings.
- Avoid wildcard imports.
- Surround operators with spaces.
    `;
  } else if (language === 'apex') {
    bestPractices = `
- Bulkify code to handle multiple records.
- Avoid SOQL/DML in loops.
- Use collections and streamline queries.
- Avoid hardcoding IDs.
- Use @future appropriately.
- Monitor governor limits.
    `;
  }

  if (customGuidelines.length > 0) {
    bestPractices += `\nCustom guidelines:\n${customGuidelines.map(g => `- ${g}`).join('\n')}`;
  }

  return `Analyze this ${language} code for best practices.
Follow these guidelines:${bestPractices}
Output ONLY a valid JSON array of objects like: [{"line":1, "start":0, "end":10, "severity":"warning", "message":"Use meaningful name", "replacement":"new_var"}]
If no issues, output [].
Code:
\`\`\`${language}
${code}
\`\`\``;
}

function parseSuggestions(output: string): Suggestion[] {
  try {
    const jsonMatch = output.match(/\[.*\]/s);
    if (jsonMatch) {
      return JSON.parse(jsonMatch[0]) as Suggestion[];
    }
    return [];
  } catch {
    return [];
  }
}

function mapSeverity(sev: string): vscode.DiagnosticSeverity {
  switch (sev.toLowerCase()) {
    case 'error': return vscode.DiagnosticSeverity.Error;
    case 'warning': return vscode.DiagnosticSeverity.Warning;
    default: return vscode.DiagnosticSeverity.Information;
  }
}

export function deactivate() {
  diagnosticCollection.clear();
}
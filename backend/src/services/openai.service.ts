import OpenAI from 'openai';
import type { DeltaJSON } from '../types/figma.js';
import { rankDelta } from './significance.service.js';

export class OpenAIService {
  private client: OpenAI;

  constructor(apiKey: string) {
    this.client = new OpenAI({ apiKey });
  }

  async generatePatchNote(delta: DeltaJSON, authorName: string): Promise<string> {
    if (delta.totalChanges === 0) {
      return 'Rien n’a changé.';
    }

    const prompt = this.buildPrompt(delta, authorName);

    try {
      const response = await this.client.chat.completions.create({
        model: 'gpt-4o-mini',
        messages: [
          {
            role: 'system',
            content:
              'Tu es un assistant spécialisé dans l\'analyse de fichiers de design Figma. ' +
              'Ton rôle est de générer des patch notes concises et factuelles, style changelog Git, ' +
              'à partir de données techniques de diff vectoriel. ' +
              'Format : liste d\'actions courtes, design-oriented, en français. ' +
              'Ne jamais inventer de données. Utiliser uniquement ce qui est fourni.',
          },
          { role: 'user', content: prompt },
        ],
        temperature: 0.2,
        max_tokens: 250,
      });

      return response.choices[0]?.message?.content?.trim() ?? this.generateFallback(delta);
    } catch {
      return this.generateFallback(delta);
    }
  }

  private buildPrompt(delta: DeltaJSON, authorName: string): string {
    const ranked = rankDelta(delta);
    const lines: string[] = [
      `Auteur de l'itération : ${authorName}`,
      `Total changements : ${delta.totalChanges}`,
      '',
    ];

    if (ranked.notableModified.length > 0) {
      lines.push('Changements notables :');
      for (const node of ranked.notableModified.slice(0, 8)) {
        const changeList = node.changes
          .map(c => `  - ${c.property} : ${c.delta ?? `${String(c.oldValue)} -> ${String(c.newValue)}`}`)
          .join('\n');
        lines.push(`• "${node.nodeName}" (${node.nodeType}) :\n${changeList}`);
      }
    }

    if (ranked.added.length > 0) {
      lines.push(`\nÉléments ajoutés : ${ranked.added.map(n => `"${n.nodeName}"`).join(', ')}`);
    }
    if (ranked.removed.length > 0) {
      lines.push(`\nÉléments supprimés : ${ranked.removed.map(n => `"${n.nodeName}"`).join(', ')}`);
    }
    if (ranked.minorCount > 0) {
      lines.push(`\nAjustements mineurs (sous-perceptuels) : ${ranked.minorCount} calque${ranked.minorCount > 1 ? 's' : ''} — à mentionner groupés.`);
    }

    lines.push(
      '\nRésume ces changements en UNE seule ligne (un titre court, style « Refonte des couleurs du header »).',
      'En français, factuel, ne jamais inventer de valeur. Pas de liste, pas de détails techniques — juste le titre.',
    );

    return lines.join('\n');
  }

  /** Sans IA : « 2 calques modifiés, 1 ajouté. » (l'auteur est déjà sur la ligne de l'itération). */
  private generateFallback(delta: DeltaJSON): string {
    const parts: string[] = [];
    const add = (n: number, verb: string) => {
      if (n === 0) return;
      const s = n > 1 ? 's' : '';
      parts.push(parts.length === 0 ? `${n} calque${s} ${verb}${s}` : `${n} ${verb}${s}`);
    };
    add(delta.modified.length, 'modifié');
    add(delta.added.length, 'ajouté');
    add(delta.removed.length, 'supprimé');
    return `${parts.join(', ')}.`;
  }
}

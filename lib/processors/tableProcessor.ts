import { BaseModalProcessor } from './base';
import type { ContextConfig } from '../context/types';

/**
 * Table modal processor for handling table content
 * Extracts and enriches table content with analysis
 */
export class TableProcessor extends BaseModalProcessor {
  private tableConfig: Partial<ContextConfig>;

  constructor(config?: Partial<ContextConfig>) {
    super(config);
    this.tableConfig = config || {};
  }

  /**
   * Generate description and entity info for table content
   */
  async generateDescription(
    modalContent: any,
    currentItemInfo?: { currentIndex?: number; currentPage?: number }
  ): Promise<{ description: string; entityInfo: any }> {
    try {
      const {
        tableBody,
        tableCaption = [],
        tableFootnote = [],
        tableImagePath,
        surroundingContext,
      } = modalContent;

      if (!tableBody) {
        throw new Error('Table body content is required');
      }

      // Extract context if available
      const hasContext = surroundingContext && surroundingContext.trim().length > 0;
      
      // Build table description with context
      const description = this.buildTableDescription({
        tableBody,
        tableCaption,
        tableFootnote,
        tableImagePath,
        surroundingContext,
        hasContext,
      });

      return {
        description,
        entityInfo: {
          name: this.generateTableName(tableCaption),
          type: 'table',
          hasImage: !!tableImagePath,
          hasContext,
        },
      };
    } catch (error) {
      console.error('Error generating table description:', error);
      return {
        description: `### Table

**Error**: Failed to process table content`,
        entityInfo: {
          name: 'unknown_table',
          type: 'table',
          error: String(error),
        },
      };
    }
  }

  /**
   * Build detailed table description
   */
  private buildTableDescription({
    tableBody,
    tableCaption,
    tableFootnote,
    tableImagePath,
    surroundingContext,
    hasContext,
  }: {
    tableBody: string;
    tableCaption: string[];
    tableFootnote: string[];
    tableImagePath?: string;
    surroundingContext?: string;
    hasContext: boolean;
  }): string {
    let description = '### Table\n\n';

    // Add captions
    if (tableCaption && tableCaption.length > 0) {
      description += `**Caption**: ${tableCaption.join(', ')}\n\n`;
    }

    // Add table body (truncate if too long)
    const maxTableLength = 1000;
    const truncatedBody =
      tableBody.length > maxTableLength
        ? `${tableBody.substring(0, maxTableLength)}\n\n*Table truncated...*`
        : tableBody;

    description += `**Data**: \n\n${truncatedBody}\n\n`;

    // Add footnotes if available
    if (tableFootnote && tableFootnote.length > 0) {
      description += `**Footnote**: ${tableFootnote.join(', ')}\n\n`;
    }

    // Add image reference if available
    if (tableImagePath) {
      description += `**Table Image**: ${tableImagePath}\n\n`;
    }

    // Add context section if available
    if (hasContext && surroundingContext) {
      description += `**Context**: *This table appears near the following content in the document.*\n\n${surroundingContext.substring(
        0,
        500
      )}\n\n`;
    }

    // Add analysis section
    description += `**Analysis**: This table contains structured data that should be referenced when answering questions about specific values, trends, comparisons, or statistical information from the document.`;

    return description;
  }

  /**
   * Generate a descriptive name for the table
   */
  private generateTableName(tableCaption: string[]): string {
    if (tableCaption && tableCaption.length > 0) {
      const captionText = tableCaption.join(' ');
      // Clean caption to make it suitable as a name
      return 'table_' + captionText.replace(/[^a-zA-Z0-9\s]/g, '').replace(/\s+/g, '_').substring(0, 50);
    }
    return 'table_' + Math.random().toString(36).substring(2, 15);
  }

  /**
   * Process a list of tables in a document
   */
  async processTables(
    tables: Array<{
      tableBody: string;
      tableCaption?: string[];
      tableFootnote?: string[];
      tableImagePath?: string;
      surroundingContext?: string;
    }>,
    documentId: string
  ): Promise<Array<{ description: string; entityInfo: any }>> {
    const results = [];

    for (let i = 0; i < tables.length; i++) {
      const table = tables[i];
      const result = await this.generateDescription({
        ...table,
        tableCaption: table.tableCaption || [],
        tableFootnote: table.tableFootnote || [],
      });

      results.push(result);
    }

    return results;
  }
}

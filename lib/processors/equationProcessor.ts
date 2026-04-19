import { BaseModalProcessor } from './base';
import type { ContextConfig } from '../context/types';
import type { EnhancedPineconeMetadata } from '../context/types';

/**
 * EquationProcessor handles mathematical equations, formulas, and expressions
 * Extracts context and generates enhanced descriptions for mathematical content
 */
export interface EquationContent {
  /** LaTeX or plain text representation of the equation */
  equationText: string;
  /** Surrounding context or description */
  surroundingContext?: string;
  /** Equation number if available */
  equationNumber?: string;
  /** Page or section reference */
  pageIndex?: number;
}

export class EquationProcessor extends BaseModalProcessor {
  constructor(config?: Partial<ContextConfig>) {
    super(config);
  }

  /**
   * Generate enhanced description and entity info for mathematical equations
   */
  async generateDescription(
    modalContent: EquationContent,
    currentItemInfo?: { currentIndex?: number; currentPage?: number }
  ): Promise<{ description: string; entityInfo: any }> {
    try {
      const { equationText, surroundingContext, equationNumber } = modalContent;

      if (!equationText || equationText.trim().length === 0) {
        throw new Error('Equation text is required');
      }

      // Extract context for this equation item
      let contextText = '';
      if (currentItemInfo) {
        contextText = this.getContextForItem(currentItemInfo);
      }

      // Build comprehensive description
      const description = this.buildEquationDescription(
        equationText,
        contextText || surroundingContext,
        equationNumber
      );

      // Generate entity info
      const entityInfo = {
        name: this.generateEntityName(equationText),
        type: 'equation' as const,
        equationText,
        equationNumber: equationNumber || null,
        hasContext: contextText.length > 0,
      };

      return {
        description,
        entityInfo,
      };
    } catch (error) {
      console.error('Error generating equation description:', error);
      throw error;
    }
  }

  /**
   * Build comprehensive LaTeX equation description with context
   */
  private buildEquationDescription(
    equationText: string,
    context?: string,
    equationNumber?: string
  ): string {
    let description = '### Mathematical Equation\n\n';

    if (equationNumber) {
      description += `**Equation ${equationNumber}**\n\n`;
    }

    // Format the equation
    const formattedEquation = this.formatEquation(equationText);
    description += `**Expression**: ${formattedEquation}\n\n`;

    // Add context if available
    if (context && context.trim().length > 0) {
      const truncatedContext = this.truncateContextForDisplay(context, 300);
      description += `**Context**: ${truncatedContext}\n\n`;
    }

    // Add analysis section
    description += this.generateEquationAnalysis(equationText, context);

    return description;
  }

  /**
   * Format equation text (wrap in $$ for LaTeX if needed)
   */
  private formatEquation(equationText: string): string {
    const trimmed = equationText.trim();

    // Check if already in LaTeX format
    if (trimmed.startsWith('$$') && trimmed.endsWith('$$')) {
      return trimmed;
    }
    if (trimmed.startsWith('$') && trimmed.endsWith('$')) {
      return trimmed;
    }
    if (trimmed.startsWith('\\(') && trimmed.endsWith('\\)')) {
      return trimmed;
    }
    if (trimmed.startsWith('\\[') && trimmed.endsWith('\\]')) {
      return trimmed;
    }

    // Wrap in $$ for block display
    return `$$${trimmed}$$`;
  }

  /**
   * Generate AI-like analysis of the equation
   */
  private generateEquationAnalysis(equationText: string, context?: string): string {
    let analysis = '**Analysis**:\\n\\n';

    // Identify equation type
    const equationType = this.identifyEquationType(equationText);
    analysis += `This is a ${equationType}. `;

    // Based on common patterns, add domain-specific notes
    if (equationText.includes('\\frac')) {
      analysis += 'It involves fractions and ratios. ';
    }
    if (equationText.includes('\\sum') || equationText.includes('\\Sigma')) {
      analysis += 'It represents a summation or series. ';
    }
    if (equationText.includes('\\int') || equationText.includes('\\int_')) {
      analysis += 'It involves integration or calculus. ';
    }
    if (equationText.includes('\\partial')) {
      analysis += 'It involves partial derivatives or differential equations. ';
    }
    if (equationText.includes('\\nabla')) {
      analysis += 'It describes gradients or vector calculus. ';
    }
    if (equationText.includes('\\alpha') || equationText.includes('\\beta') || equationText.includes('\\gamma')) {
      analysis += 'It uses Greek letters which typically represent constants or parameters. ';
    }

    if (context) {
      analysis += this.inferEquationPurpose(context, equationType);
    }

    analysis += 'This equation plays a key role in the mathematical framework presented.\\n';

    return analysis + '\\n';
  }

  /**
   * Identify the type of equation
   */
  private identifyEquationType(equationText: string): string {
    const equation = equationText.toLowerCase();

    if (equation.includes('energy') || equation.includes('e=') || equation.includes('mc^2')) {
      return 'physics equation (likely related to energy, mass, or relativity)';
    }
    if (equation.includes('f=') && equation.includes('ma')) {
      return 'physics equation (force and acceleration)';
    }
    if (equation.includes('\\int')) {
      return 'integral/integral equation of calculus';
    }
    if (equation.includes('\\frac') && (equation.includes('dy') || equation.includes('dx'))) {
      return 'differential equation';
    }
    if (equation.includes('\\sum') || equation.includes('\\Sigma')) {
      return 'summation or series equation';
    }
    if (equation.includes('\\partial')) {
      return 'partial differential equation';
    }
    if (equation.includes('\\hat{\\psi}') || equation.includes('\\psi')) {
      return 'quantum mechanics equation (wave function)';
    }
    if (equation.includes('e^{') || equation.includes('log')) {
      return 'logarithmic or exponential equation';
    }
    if (equation.includes('a_') || equation.includes('b_') || equation.includes('c_')) {
      return 'algebraic equation with indexed variables';
    }
    if (equation.includes('\\begin{matrix}') || equation.includes('\\end{matrix}')) {
      return 'matrix equation of linear algebra';
    }
    if (equation.includes('\\nabla')) {
      return 'vector calculus equation';
    }

    if (equation.includes('\\alpha') || equation.includes('\\beta')) {
      return 'general mathematical equation';
    }

    return 'mathematical equation or expression';
  }

  /**
   * Infer the purpose of the equation based on context
   */
  private inferEquationPurpose(context: string, equationType: string): string {
    const lowerContext = context.toLowerCase();

    if (lowerContext.includes('derive') || lowerContext.includes('derivation')) {
      return 'It is used to derive or prove a mathematical relationship. ';
    }
    if (lowerContext.includes('solve') || lowerContext.includes('solution')) {
      return 'It is used to solve complex problems in this domain. ';
    }
    if (lowerContext.includes('model') || lowerContext.includes('modeling')) {
      return 'It models key relationships between variables. ';
    }
    if (lowerContext.includes('approximate') || lowerContext.includes('approximation')) {
      return 'It provides an approximation or estimate for complex phenomena. ';
    }
    if (lowerContext.includes('boundary condition') || lowerContext.includes('initial condition')) {
      return 'It establishes boundary or initial conditions for the system. ';
    }

    return 'It describes important mathematical relationships. ';
  }

  /**
   * Generate entity name for the equation
   */
  private generateEntityName(equationText: string): string {
    // Create a hash-like name based on equation content
    const cleaned = equationText.replace(/[^a-zA-Z0-9]/g, '').substring(0, 20);
    return `equation_${cleaned}`;
  }

  /**
   * Truncate context for display purposes
   */
  private truncateContextForDisplay(context: string, maxLength: number): string {
    return context.length > maxLength ? `${context.substring(0, maxLength)}...` : context;
  }

  /**
   * Store equation chunk in Pinecone
   */
  async storeEquation(
    equationContent: EquationContent,
    documentId: string,
    chunkIndex: number
  ): Promise<EnhancedPineconeMetadata | null> {
    try {
      const { description, entityInfo } = await this.generateDescription(equationContent, {
        currentIndex: chunkIndex,
        currentPage: equationContent.pageIndex,
      });

      const equationChunk: EnhancedPineconeMetadata = {
        id: `${documentId}_equation_${chunkIndex}_${Date.now()}`,
        values: [], // To be populated by embedding
        metadata: {
          documentId,
          chunkIndex,
          text: description,
          headings: [],
          imageUrls: [],
          isMultimodalEnhanced: true,
          entityName: entityInfo.name,
          contentType: 'equation',
          hasContext: !!(equationContent.surroundingContext || this.getContextForItem({ currentIndex: chunkIndex })),
          contextSource: 'equation_extractor',
          metadataTimestamp: Date.now(),
          equationNumber: entityInfo.equationNumber,
        },
      };

      return await this.processModalContent(
        equationContent,
        documentId,
        chunkIndex,
        [equationChunk]
      );
    } catch (error) {
      console.error('Error storing equation:', error);
      return null;
    }
  }
}


/**
 * Entity Vector Operations
 * Manages entity embeddings in Pinecone for improved recall and mult-dimensional search
 */

import { upsertVectors, queryVectors } from "./pinecone"
import type { GraphNode } from "../graph"
import { env } from "@/lib/env"

export const ENTITY_NAMESPACE = "entities"

export interface EntityVector {
  id: string
  values: number[]
  metadata: {
    nodeId: string
    entityName: string
    entityType: string
    description?: string
    documentId: string
    filePath: string
    sourceChunkId?: string
    createdAt: number
    parentEntity?: string
    hierarchicalPath?: string
  }
}

/**
 * Index an entity into the entity vector store
 */
export async function indexEntity(node: GraphNode, documentId: string, filePath: string): Promise<void> {
  if (!node.embedding) {
    throw new Error(`Cannot index entity ${node.id} without embedding`)
  }

  const entityVector: EntityVector = {
    id: `entity-${node.id}-${Date.now()}`,
    values: node.embedding,
    metadata: {
      nodeId: node.id,
      entityName: node.name,
      entityType: node.type,
      description: node.description || "",
      documentId,
      filePath,
      createdAt: node.createdAt || Date.now(),
    },
  }

  // Store in Pinecone using the entities namespace
  // Note: Pinecone doesn't support namespaces in the SDK directly, we'll use ID prefix
  await upsertVectors([{ ...entityVector, id: `${ENTITY_NAMESPACE}:${entityVector.id}` }])

  console.log(`[Entities] Indexed entity: ${node.name} (${node.type}) from ${documentId}`)
}

/**
 * Query entities related to a query embedding
 * Returns similar entities based on vector similarity
 */
export async function queryEntities(
  queryEmbedding: number[],
  topK = 10,
  filter?: { documentId?: string; entityType?: string }
): Promise<{ nodes: GraphNode[]; similarities: number[] }> {
  try {
    const result = await queryVectors(queryEmbedding, topK, filter?.documentId ? { documentId: filter.documentId } : undefined)

    // Extract entity vectors
    const entityMatches = result.matches.filter(match => match.id?.startsWith(`${ENTITY_NAMESPACE}:`))

    const nodes: GraphNode[] = []
    const similarities: number[] = []

    for (const match of entityMatches) {
      if (match.metadata && typeof match.metadata === 'object' && 'entityName' in match.metadata) {
        const metadata = match.metadata as unknown as EntityVector["metadata"]
        const node: GraphNode = {
          id: metadata.nodeId,
          name: metadata.entityName,
          type: metadata.entityType,
          description: metadata.description,
          createdAt: metadata.createdAt,
        }
        nodes.push(node)
        similarities.push(match.score || 0)
      }
    }

    return { nodes, similarities }
  } catch (error) {
    console.error('[Entities] Error querying entities:', error)
    return { nodes: [], similarities: [] }
  }
}

/**
 * Find highly similar entities
 * Used for entity-based recall expansion
 */
export async function findRelatedEntities(
  queryEmbedding: number[],
  similarityThreshold = 0.75,
  maxResults = 10,
  filter?: { documentId?: string }
): Promise<GraphNode[]> {
  const { nodes, similarities } = await queryEntities(queryEmbedding, maxResults * 2, filter) // Get more candidates

  const filteredNodes: GraphNode[] = []
  for (let i = 0; i < nodes.length; i++) {
    if (similarities[i] >= similarityThreshold) {
      filteredNodes.push(nodes[i])
    }
  }

  return filteredNodes.slice(0, maxResults)
}

/**
 * Delete all entities for a document
 */
export async function deleteEntitiesByDocumentId(documentId: string): Promise<void> {
  const { deleteVectorsByPrefixAndDocumentId } = await import("./pinecone")
  await deleteVectorsByPrefixAndDocumentId(`${ENTITY_NAMESPACE}:`, documentId)
  console.log(`[Entities] Deleted entities for document: ${documentId}`)
}

/**
 * Get entity count statistics
 */
export function getEntityStats(): { totalEntities: number; byType: Record<string, number> } {
  // This would require querying the vector DB
  // For now, return placeholder
  return {
    totalEntities: 0,
    byType: {},
  }
}

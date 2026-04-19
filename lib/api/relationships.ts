/**
 * Relationship Vector Operations
 * Manages relationship embeddings for graph-based traversal in Pinecone
 */

import { upsertVectors, queryVectors } from "./pinecone"
import type { GraphEdge, GraphNode } from "../graph"
import { env } from "@/lib/env"

export const RELATIONSHIP_NAMESPACE = "relationships"

export interface RelationshipVector {
  id: string
  values: number[]
  metadata: {
    edgeId: string
    sourceId: string
    targetId: string
    sourceName: string
    targetName: string
    relationshipType: string
    weight: number
    description?: string
    keywords?: string
    documentId: string
    sourceChunkId?: string
    createdAt: number
  }
}

/**
 * Index a relationship edge into the relationship vector store
 */
export async function indexRelationship(
  edge: GraphEdge,
  sourceNode: GraphNode,
  targetNode: GraphNode,
  documentId: string
): Promise<void> {
  if (!sourceNode.embedding || !targetNode.embedding) {
    throw new Error(`Cannot index relationship: source or target node lacks embedding`)
  }

  // Relationship embedding can be a combination of source/target embeddings
  // For simplicity, we'll use the source embedding
  const relationshipVector: RelationshipVector = {
    id: `rel-${edge.id}`,
    values: sourceNode.embedding,
    metadata: {
      edgeId: edge.id,
      sourceId: sourceNode.id,
      targetId: targetNode.id,
      sourceName: sourceNode.name,
      targetName: targetNode.name,
      relationshipType: edge.type,
      weight: edge.weight,
      description: edge.description,
      keywords: edge.keywords,
      documentId,
      createdAt: Date.now(),
    },
  }

  // Store with relationship namespace prefix
  await upsertVectors([{ ...relationshipVector, id: `${RELATIONSHIP_NAMESPACE}:${relationshipVector.id}` }])

  console.log(
    `[Relationships] Indexed relationship: ${sourceNode.name} --${edge.type}--> ${targetNode.name} from ${documentId}`
  )
}

/**
 * Query relationships for a query embedding
 */
export async function queryRelationships(
  queryEmbedding: number[],
  topK = 10,
  filter?: { documentId?: string; relationshipType?: string }
): Promise<GraphEdge[]> {
  try {
    const result = await queryVectors(queryEmbedding, topK, filter?.documentId ? { documentId: filter.documentId } : undefined)

    // Filter relationship vectors
    const relMatches = result.matches.filter(match => match.id?.startsWith(`${RELATIONSHIP_NAMESPACE}:`))

    const edges: GraphEdge[] = []
    for (const match of relMatches) {
      if (match.metadata && typeof match.metadata === 'object' && 'relationshipType' in match.metadata) {
        const metadata = match.metadata as unknown as RelationshipVector['metadata']
        const edge: GraphEdge = {
          id: metadata.edgeId,
          source: metadata.sourceId,
          target: metadata.targetId,
          type: metadata.relationshipType,
          weight: metadata.weight,
          description: metadata.description,
          keywords: metadata.keywords,
          metadata: { documentId: metadata.documentId },
        }
        edges.push(edge)
      }
    }

    return edges
  } catch (error) {
    console.error('[Relationships] Error querying relationships:', error)
    return []
  }
}

/**
 * Find relationships for improved recall
 * Returns relationships that connect high-similarity entities
 */
export async function findRelevantRelationships(
  queryEmbedding: number[],
  similarityThreshold = 0.7,
  maxResults = 10
): Promise<GraphEdge[]> {
  const relatedEdges = await queryRelationships(queryEmbedding, maxResults * 2)

  // Filter by weight (higher weight = more important)
  return relatedEdges
    .filter(edge => edge.weight >= similarityThreshold || edge.type === 'belongs_to')
    .slice(0, maxResults)
}

/**
 * Delete all relationships for a document
 */
export async function deleteRelationshipsByDocumentId(documentId: string): Promise<void> {
  const { deleteVectorsByPrefixAndDocumentId } = await import("./pinecone")
  await deleteVectorsByPrefixAndDocumentId(`${RELATIONSHIP_NAMESPACE}:`, documentId)
  console.log(`[Relationships] Deleted relationships for document: ${documentId}`)
}

/**
 * Get graph traversal results for improved recall
 * This simulates LightRAG's vector-graph fusion
 */
export async function getGraphTraversalResults(
  queryEmbedding: number[],
  initialNodes: GraphNode[],
  maxTraversalDepth = 3,
  minEdgeWeight = 5.0
): Promise<GraphNode[]> {
  const resultNodes = new Map<string, GraphNode>()
  const visitedNodes = new Set<string>()
  const traversalQueue: { nodeId: string; depth: number }[] = []

  // Start traversal from initial nodes
  for (const node of initialNodes) {
    resultNodes.set(node.id, node)
    traversalQueue.push({ nodeId: node.id, depth: 0 })
  }

  // Traversal queue (BFS)
  while (traversalQueue.length > 0) {
    const { nodeId, depth } = traversalQueue.shift()!
    if (depth >= maxTraversalDepth) continue

    // This simulates the traversal - in practice, query relationships
    // For simplicity, we'll expand the search for related entities
    const relatedEdges = await findRelevantRelationships(queryEmbedding, minEdgeWeight, maxTraversalDepth - depth)

    for (const edge of relatedEdges) {
      const relatedNodeId = edge.source === nodeId ? edge.target : edge.source

      if (!visitedNodes.has(relatedNodeId) && edge.weight >= minEdgeWeight) {
        visitedNodes.add(relatedNodeId)

        // For demo, we don't have actual node data here - in production you'd fetch it
        // This simulates the graph expansion
      }
    }
  }

  return Array.from(resultNodes.values())
}

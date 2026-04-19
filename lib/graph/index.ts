/**
 * Lightweight Graph Management Module
 * Provides in-memory graph storage for entity relationships
 * Mimics LightRAG's knowledge graph functionality without Neo4j dependency
 */

export interface GraphNode {
  id: string
  name: string
  type: string
  description?: string
  metadata?: Record<string, any>
  embedding?: number[]
  createdAt: number
}

export interface GraphEdge {
  id: string
  source: string
  target: string
  type: string
  weight: number
  description?: string
  keywords?: string
  metadata?: Record<string, any>
}

export interface RelationshipPath {
  path: GraphNode[]
  totalWeight: number
  depth: number
}

/**
 * In-memory graph manager for entity relationships
 * Designed to mimic LightRAG's graph functionality with minimal overhead
 */
export class GraphManager {
  private nodes = new Map<string, GraphNode>()
  private edges = new Map<string, GraphEdge>()
  private adjacency = new Map<string, Set<string>>()
  private reverseAdjacency = new Map<string, Set<string>>()

  /**
   * Add a node to the graph
   */
  addNode(node: Omit<GraphNode, 'createdAt'>): GraphNode {
    const fullNode: GraphNode = {
      ...node,
      createdAt: Date.now(),
    }

    this.nodes.set(node.id, fullNode)

    // Initialize adjacency sets
    if (!this.adjacency.has(node.id)) {
      this.adjacency.set(node.id, new Set())
    }
    if (!this.reverseAdjacency.has(node.id)) {
      this.reverseAdjacency.set(node.id, new Set())
    }

    return fullNode
  }

  /**
   * Add an edge between nodes
   */
  addEdge(edge: Omit<GraphEdge, 'id'>): GraphEdge {
    const fullEdge: GraphEdge = {
      ...edge,
      id: `${edge.source}--${edge.target}--${edge.type}`,
    }

    this.edges.set(fullEdge.id, fullEdge)

    // Update adjacency maps
    const sourceAdj = this.adjacency.get(edge.source) || new Set()
    sourceAdj.add(edge.target)
    this.adjacency.set(edge.source, sourceAdj)

    const targetRev = this.reverseAdjacency.get(edge.target) || new Set()
    targetRev.add(edge.source)
    this.reverseAdjacency.set(edge.target, targetRev)

    return fullEdge
  }

  /**
   * Get a node by ID
   */
  getNode(id: string): GraphNode | undefined {
    return this.nodes.get(id)
  }

  /**
   * Get an edge by ID
   */
  getEdge(id: string): GraphEdge | undefined {
    return this.edges.get(id)
  }

  /**
   * Get all neighbors of a node (outgoing edges)
   */
  getNeighbors(nodeId: string): GraphNode[] {
    const neighborIds = this.adjacency.get(nodeId) || new Set()
    return Array.from(neighborIds)
      .map(id => this.nodes.get(id))
      .filter((node): node is GraphNode => node !== undefined)
  }

  /**
   * Get all reverse neighbors (incoming edges)
   */
  getReverseNeighbors(nodeId: string): GraphNode[] {
    const neighborIds = this.reverseAdjacency.get(nodeId) || new Set()
    return Array.from(neighborIds)
      .map(id => this.nodes.get(id))
      .filter((node): node is GraphNode => node !== undefined)
  }

  /**
   * Find shortest path between two nodes
   * Uses BFS to find shortest path by weight
   */
  findPath(source: string, target: string, maxDepth = 5): RelationshipPath | null {
    if (source === target) {
      return {
        path: [this.nodes.get(source)!].filter(Boolean),
        totalWeight: 0,
        depth: 0,
      }
    }

    // BFS with priority queue (Dijkstra)
    const queue: { node: string; path: string[]; weight: number }[] = [
      { node: source, path: [source], weight: 0 },
    ]
    const visited = new Set<string>()

    while (queue.length > 0) {
      // Sort by weight for Dijkstra's algorithm
      queue.sort((a, b) => a.weight - b.weight)

      const { node, path, weight } = queue.shift()!

      if (node === target) {
        return {
          path: path.map(id => this.nodes.get(id)!).filter(Boolean),
          totalWeight: weight,
          depth: path.length - 1,
        }
      }

      if (visited.has(node)) continue
      visited.add(node)

      if (path.length >= maxDepth) continue

      const neighbors = this.getNeighbors(node)
      for (const neighbor of neighbors) {
        const edge = this.getEdge(`${node}--${neighbor.id}--belongs_to`)
        const edgeWeight = edge?.weight || 1.0

        queue.push({
          node: neighbor.id,
          path: [...path, neighbor.id],
          weight: weight + edgeWeight,
        })
      }
    }

    return null
  }

  /**
   * Traverse graph from a starting node
   */
  traverse(startNodeId: string, maxDepth = 3): {
    nodes: GraphNode[]
    edges: GraphEdge[]
  } {
    const visitedNodes = new Set<string>()
    const visitedEdges = new Set<string>()
    const resultNodes: GraphNode[] = []
    const resultEdges: GraphEdge[] = []

    const stack: { nodeId: string; depth: number }[] = [{ nodeId: startNodeId, depth: 0 }]

    while (stack.length > 0) {
      const { nodeId, depth } = stack.pop()!

      if (visitedNodes.has(nodeId) || depth > maxDepth) continue
      visitedNodes.add(nodeId)

      const node = this.nodes.get(nodeId)
      if (node) {
        resultNodes.push(node)
      }

      const neighbors = this.getNeighbors(nodeId)
      if (depth < maxDepth) {
        for (const neighbor of neighbors) {
          const edge = this.edges.get(`${nodeId}--${neighbor.id}--belongs_to`)
          if (edge && !visitedEdges.has(edge.id)) {
            visitedEdges.add(edge.id)
            resultEdges.push(edge)
          }

          stack.push({ nodeId: neighbor.id, depth: depth + 1 })
        }
      }
    }

    return { nodes: resultNodes, edges: resultEdges }
  }

  /**
   * Add belongs_to relationship (hierarchical structure)
   */
  addBelongsToRelationship(parentId: string, childId: string, weight = 10.0): GraphEdge {
    return this.addEdge({
      source: childId,
      target: parentId,
      type: 'belongs_to',
      weight,
      keywords: 'belongs_to,part_of,contained_in',
    })
  }

  /**
   * Find related entities to a query embedding
   * This simulates LightRAG's vector-graph fusion
   */
  findRelatedEntities(
    queryEmbedding: number[],
    similarityThreshold = 0.7,
    maxResults = 10
  ): { node: GraphNode; similarity: number }[] {
    const results: { node: GraphNode; similarity: number }[] = []

    for (const [nodeId, node] of this.nodes) {
      if (node.embedding) {
        const similarity = cosineSimilarity(queryEmbedding, node.embedding)
        if (similarity >= similarityThreshold) {
          results.push({ node, similarity })
        }
      }
    }

    return results
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, maxResults)
  }

  /**
   * Get stats about the graph
   */
  getStats(): {
    nodeCount: number
    edgeCount: number
    entityTypes: Map<string, number>
    edgeTypes: Map<string, number>
  } {
    const entityTypes = new Map<string, number>()
    const edgeTypes = new Map<string, number>()

    for (const node of this.nodes.values()) {
      entityTypes.set(node.type, (entityTypes.get(node.type) || 0) + 1)
    }

    for (const edge of this.edges.values()) {
      edgeTypes.set(edge.type, (edgeTypes.get(edge.type) || 0) + 1)
    }

    return {
      nodeCount: this.nodes.size,
      edgeCount: this.edges.size,
      entityTypes,
      edgeTypes,
    }
  }

  /**
   * Serialize graph to JSON
   */
  serialize(): { nodes: GraphNode[]; edges: GraphEdge[] } {
    return {
      nodes: Array.from(this.nodes.values()),
      edges: Array.from(this.edges.values()),
    }
  }

  /**
   * Deserialize graph from JSON
   */
  deserialize(data: { nodes: GraphNode[]; edges: GraphEdge[] }): void {
    this.nodes.clear()
    this.edges.clear()
    this.adjacency.clear()
    this.reverseAdjacency.clear()

    for (const node of data.nodes) {
      this.addNode({
        id: node.id,
        name: node.name,
        type: node.type,
        description: node.description,
        metadata: node.metadata,
        embedding: node.embedding,
      })
    }

    for (const edge of data.edges) {
      this.addEdge({
        source: edge.source,
        target: edge.target,
        type: edge.type,
        weight: edge.weight,
        description: edge.description,
        keywords: edge.keywords,
        metadata: edge.metadata,
      })
    }
  }
}

/**
 * Global graph manager instance
 */
let globalGraphManager: GraphManager | null = null

export function getGlobalGraphManager(): GraphManager {
  if (!globalGraphManager) {
    globalGraphManager = new GraphManager()
  }
  return globalGraphManager
}

/**
 * Cosine similarity between two vectors
 */
function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length) return 0

  let dotProduct = 0
  let normA = 0
  let normB = 0

  for (let i = 0; i < a.length; i++) {
    dotProduct += a[i] * b[i]
    normA += a[i] * a[i]
    normB += b[i] * b[i]
  }

  if (normA === 0 || normB === 0) return 0

  return dotProduct / (Math.sqrt(normA) * Math.sqrt(normB))
}

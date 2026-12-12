import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  EvaluateOpportunityFitSchema,
  GetOpportunityDetailsSchema,
  GetSourceHealthSchema,
  ProposeSaveOpportunitySchema,
  RetrieveEvidenceSchema,
  RetrieveHistoricalContextSchema,
  SearchOpportunitiesSchema,
  SearchSignalsSchema,
  executeVantageMcpTool,
} from "../src/lib/mcp/tools.ts";

const mcpAuthorized =
  Boolean(process.env.VANTAGE_MCP_AUTHORIZED?.trim() === "true") ||
  process.env.NODE_ENV !== "production";

const server = new McpServer({
  name: "vantage-intelligence-mcp",
  version: "0.3.0",
});

function formatToolOutput(result) {
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(result, null, 2),
      },
    ],
    isError: !result.ok,
  };
}

server.registerTool(
  "search_opportunities",
  {
    description:
      "Search persisted real-world and benchmark opportunities with BM25 lexical matching, domain/geography filters, freshness, deadlines, and eligibility provenance (read-only).",
    inputSchema: SearchOpportunitiesSchema,
  },
  async (args) =>
    formatToolOutput(
      await executeVantageMcpTool("search_opportunities", args, {
        authorized: mcpAuthorized,
        actor: "mcp_stdio",
      })
    )
);

server.registerTool(
  "get_opportunity_details",
  {
    description: "Fetch detailed metadata, quality scores, eligibility, and evidence excerpts for an opportunity ID (read-only).",
    inputSchema: GetOpportunityDetailsSchema,
  },
  async (args) =>
    formatToolOutput(
      await executeVantageMcpTool("get_opportunity_details", args, {
        authorized: mcpAuthorized,
        actor: "mcp_stdio",
      })
    )
);

server.registerTool(
  "search_intelligence_signals",
  {
    description: "Search market, policy, and research signals from arXiv, Hugging Face Papers, and Hacker News (read-only).",
    inputSchema: SearchSignalsSchema,
  },
  async (args) =>
    formatToolOutput(
      await executeVantageMcpTool("search_intelligence_signals", args, {
        authorized: mcpAuthorized,
        actor: "mcp_stdio",
      })
    )
);

server.registerTool(
  "retrieve_evidence",
  {
    description: "Run VANTAGE Phase 2 Hybrid RRF/BM25/Vector evidence retrieval with chunk citations and claim support verification (read-only).",
    inputSchema: RetrieveEvidenceSchema,
  },
  async (args) =>
    formatToolOutput(
      await executeVantageMcpTool("retrieve_evidence", args, {
        authorized: mcpAuthorized,
        actor: "mcp_stdio",
      })
    )
);

server.registerTool(
  "get_source_health",
  {
    description: "Inspect source registry health, last sync latency, and per-source ingestion counts (read-only).",
    inputSchema: GetSourceHealthSchema,
  },
  async (args) =>
    formatToolOutput(
      await executeVantageMcpTool("get_source_health", args, {
        authorized: mcpAuthorized,
        actor: "mcp_stdio",
      })
    )
);

server.registerTool(
  "evaluate_opportunity_fit",
  {
    description: "Evaluate an opportunity against the authorized user profile using VANTAGE's deterministic quality and personal-fit scorer (read-only, requires authorization).",
    inputSchema: EvaluateOpportunityFitSchema,
  },
  async (args) =>
    formatToolOutput(
      await executeVantageMcpTool("evaluate_opportunity_fit", args, {
        authorized: mcpAuthorized,
        actor: "mcp_stdio",
      })
    )
);

server.registerTool(
  "retrieve_historical_context",
  {
    description: "Retrieve curated 10-year historical precedent patterns matching a domain or topic (read-only).",
    inputSchema: RetrieveHistoricalContextSchema,
  },
  async (args) =>
    formatToolOutput(
      await executeVantageMcpTool("retrieve_historical_context", args, {
        authorized: mcpAuthorized,
        actor: "mcp_stdio",
      })
    )
);

server.registerTool(
  "propose_save_opportunity",
  {
    description: "Save an opportunity to the workspace tracker (state-changing: requires both authorization and explicit humanApproved=true).",
    inputSchema: ProposeSaveOpportunitySchema,
  },
  async (args) =>
    formatToolOutput(
      await executeVantageMcpTool("propose_save_opportunity", args, {
        authorized: mcpAuthorized,
        humanApproved: Boolean(args.humanApproved),
        actor: "mcp_stdio",
      })
    )
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("VANTAGE MCP stdio server failed:", err);
  process.exit(1);
});

"""Private read-only iSpace MCP adapter; loopback only, behind an authenticated HTTPS gateway."""
import logging
import os

from mcp.server.fastmcp import FastMCP

from . import tools

READ_ONLY_TOOLS = (
    tools.site_info, tools.list_courses, tools.course_contents,
    tools.list_assignments, tools.submission_status, tools.upcoming_deadlines,
    tools.announcements, tools.course_text,
)


def build() -> FastMCP:
    app = FastMCP("BNBU Campus", host="127.0.0.1", port=8765,
                  stateless_http=True, json_response=True)
    for fn in READ_ONLY_TOOLS:
        app.tool()(fn)
    return app


def main() -> None:
    if os.environ.get("ISPACE_URL", "https://ispace.bnbu.edu.cn").rstrip("/") != "https://ispace.bnbu.edu.cn":
        raise SystemExit("Only the official BNBU iSpace endpoint is supported.")
    if not os.environ.get("ISPACE_TOKEN"):
        raise SystemExit("Set ISPACE_TOKEN securely in your runtime, not in source or chat.")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    logging.getLogger("httpcore").setLevel(logging.WARNING)
    build().run(transport="streamable-http")


if __name__ == "__main__":
    main()

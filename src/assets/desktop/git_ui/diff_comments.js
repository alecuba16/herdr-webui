(function () {
  // Orca's minimal diff-comment port (findings/8 section 6): inline rows
  // after the anchored line, one shared gutter `+` button, FNV-1a line
  // pinning with excerpt fallback, formatComment escape rules verbatim.
  function createGitUiDiffComments({ state, active, api, esc, arg, render, currentMode }) {
    const commentsByFile = {};

    function loadComments() {
      const view = active();
      if (!view || !view.cwd) return Promise.resolve([]);
      return api(`/api/git-ui/comments?cwd=${encodeURIComponent(view.cwd)}`)
        .then((data) => {
          const comments = Array.isArray(data.comments) ? data.comments : [];
          for (const key of Object.keys(commentsByFile)) delete commentsByFile[key];
          for (const comment of comments) {
            const file = String(comment.filePath || "");
            if (!file) continue;
            (commentsByFile[file] = commentsByFile[file] || []).push(comment);
          }
          return comments;
        })
        .catch(() => []);
    }

    function fnv1a(text) {
      let hash = 0xcbf29ce484222325;
      const trimmed = String(text || "").trim();
      for (let i = 0; i < trimmed.length; i++) {
        hash ^= trimmed.charCodeAt(i);
        hash = Math.imul(hash, 0x100000001b3);
      }
      return hash;
    }

    // Pinning per findings/8: exact line + hash match first, then outward
    // nearest-line hash search, then 40-char excerpt prefix, then the
    // stored line with a moved marker.
    function pinComment(comment, rows) {
      const target = comment.lineNumber || 0;
      if (!rows.length || !target) return comment;
      const lineAt = (row) => {
        const line = row.line || row.new_line || row.old_line;
        return line ? line.content : "";
      };
      const numberAt = (row) => {
        const line = row.line || row.new_line || row.old_line;
        return line ? line.new_line_number || line.old_line_number : 0;
      };
      const hash = comment.lineHash;
      if (hash && numberAt(rows[target - 1]) === target && fnv1a(lineAt(rows[target - 1])) === hash)
        return comment;
      if (hash) {
        for (let distance = 1; distance < rows.length; distance++) {
          for (const index of [target - 1 - distance, target - 1 + distance]) {
            const row = rows[index];
            if (row && fnv1a(lineAt(row)) === hash) {
              const lineNumber = numberAt(row);
              if (lineNumber) return Object.assign({}, comment, { lineNumber, moved: true });
            }
          }
        }
      }
      const excerpt = String(comment.excerpt || "").trim().slice(0, 40);
      if (excerpt) {
        const hit = rows.find((row) => lineAt(row).trim().startsWith(excerpt));
        if (hit) {
          const lineNumber = numberAt(hit);
          if (lineNumber) return Object.assign({}, comment, { lineNumber, moved: true });
        }
      }
      return Object.assign({}, comment, { unanchored: true });
    }

    function commentsFor(path, rows) {
      const stored = commentsByFile[path];
      if (!stored || !stored.length) return [];
      // Sent notes keep rendering with their stamp; the send filter runs
      // separately so a re-render never hides what was delivered.
      return stored.map((comment) => pinComment(comment, rows));
    }

    function saveComment(comment) {
      const view = active();
      if (!view || !view.cwd) return Promise.reject(new Error("no active repo"));
      return api("/api/git-ui/comments", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cwd: view.cwd, op: "upsert", comment }),
      }).then((data) => {
        const comments = Array.isArray(data.comments) ? data.comments : [];
        for (const key of Object.keys(commentsByFile)) delete commentsByFile[key];
        for (const entry of comments) {
          const file = String(entry.filePath || "");
          if (!file) continue;
          (commentsByFile[file] = commentsByFile[file] || []).push(entry);
        }
        render();
        return data;
      });
    }

    function deleteComment(id) {
      const view = active();
      if (!view || !view.cwd) return Promise.resolve();
      return api("/api/git-ui/comments", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cwd: view.cwd, op: "delete", comment: { id } }),
      }).then(() => loadComments().then(() => render()));
    }

    function addComment(path, lineNumber, body, lineContent) {
      const view = active() || {};
      if (currentMode() === "readonly-compare" || view.readonly) return;
      const trimmed = String(body || "").trim();
      if (!trimmed) return;
      const content = String(lineContent || "").trim();
      saveComment({
        filePath: path,
        lineNumber,
        body: trimmed,
        lineHash: content ? fnv1a(content) : null,
        excerpt: content,
      });
    }

    // Direct port of diff-comments-format.ts: backslash doubled, double
    // quote, CR, LF escaped, no preamble, blocks joined with a blank line.
    function formatComment(comment) {
      const escBody = String(comment.body)
        .replace(/\\/g, "\\\\")
        .replace(/"/g, '\\"')
        .replace(/\r/g, "\\r")
        .replace(/\n/g, "\\n");
      const loc =
        comment.lineNumber === 0
          ? "Scope: file"
          : comment.startLine && comment.startLine !== comment.lineNumber
          ? `Lines: ${comment.startLine}-${comment.lineNumber}`
          : `Line: ${comment.lineNumber}`;
      return [`File: ${comment.filePath}`, loc, `User comment: "${escBody}"`].join("\n");
    }

    function sendComments(paneId) {
      const view = active();
      if (!view || !view.cwd) return Promise.reject(new Error("no active repo"));
      const unsent = Object.values(commentsByFile)
        .flat()
        .filter((comment) => comment && comment.id && !comment.sentAt);
      if (!unsent.length) return Promise.resolve({ sent: 0 });
      const prompt = unsent.map(formatComment).join("\n\n");
      const ids = unsent.map((comment) => comment.id);
      return api(`/api/panes/${encodeURIComponent(paneId)}/submit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: prompt }),
      }).then(() =>
        api("/api/git-ui/comments", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ cwd: view.cwd, op: "mark-sent", comment: { ids } }),
        }).then((data) => {
          loadComments();
          return { sent: ids.length };
        })
      );
    }

    function renderCommentRow(comment, path) {
      const sent = comment.sentAt
        ? '<span class="git-ui-comment-sent" title="delivered">sent</span>'
        : "";
      const moved = comment.moved ? ' <span class="git-ui-comment-moved">moved?</span>' : "";
      return `<div class="git-ui-comment-row" data-comment-id="${arg(comment.id)}"><div class="git-ui-comment-body">${sent}${moved}${esc(comment.body)}</div><div class="git-ui-comment-actions"><button class="git-ui-btn" title="Delete this comment" onclick="HerdrGitUi.deleteDiffComment('${arg(comment.id)}')">Delete</button></div></div>`;
    }

    function renderCommentsFor(path, rows) {
      const comments = commentsFor(path, rows);
      if (!comments.length) return "";
      return comments.map((comment) => renderCommentRow(comment, path)).join("");
    }

    return {
      loadComments,
      commentsByFile,
      commentsFor,
      addComment,
      deleteComment,
      formatComment,
      sendComments,
      renderCommentRow,
      renderCommentsFor,
      fnv1a,
    };
  }

  globalThis.HerdrGitUiDiffCommentsModule = { create: createGitUiDiffComments };
})();
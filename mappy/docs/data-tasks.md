# Data tasks

After a successful table, filtered search, count-with-condition, statistics, grouping, or data-quality query, Mappy keeps a structured data task. Expand **Data task** above the conversation to inspect its layer, additional filter, scope, field/order, and last successful run time.

- **Refresh** reruns the task. For current-view tasks it uses the map extent at the time of the new run.
- **Use current view / Use whole layer** changes only spatial scope.
- **Remove my filter** removes Mappy's additional condition. Authored layer definition filters remain in effect.
- **Count matches / Show matching rows** changes the presentation of ordinary row queries while preserving filters, scope, and sorting. These controls are omitted for ranked and summarized tasks.

The equivalent local chat requests are “refresh results”, “rerun that”, “use current view”, “only in this view”, “use whole layer”, “across the whole layer”, and “remove my filter”. These task edits do not require an LLM or an MCP server. Layer data still comes from the configured ArcGIS source.

A failed revision preserves the last successful task. Old controls expire after a successful revision. Switching maps, removing/replacing the source layer, or starting a new conversation invalidates the task. Moving within the same map does not automatically rerun it; use Refresh when ready.

The panel describes a query, not a saved copy of its results. Authored filters, access permissions, and service data may change between runs. Browser refresh does not persist task state.

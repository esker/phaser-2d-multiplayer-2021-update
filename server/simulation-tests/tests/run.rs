// This file delegates to the shared simulation test suite.
// It lives in simulation-tests/ which has zero SpacetimeDB dependencies,
// so `cargo test` works on native targets without WASM host ABI symbols.

#[path = "../../tests/simulation.rs"]
mod simulation;


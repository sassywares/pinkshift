# Pinkshift concepts

## Model selection

- **Virtual router** — The Pinkshift model selected in Pi that chooses a physical model for each request.
- **Physical responder** — The provider model that produced an answer, which can differ from the model selected in Pi.
- **Provider scope** — A restriction that keeps a router’s choices within one physical provider, unlike general Auto.

## Context management

- **Routing headroom** — Space Pinkshift sets aside for a physical model’s response and input uncertainty before admitting a request, distinct from Pi’s reserve for triggering compaction.
- **Turn checkpoint** — A summary of older history that preserves the recent exchange so Pi can continue from the completed turn without repeating it.

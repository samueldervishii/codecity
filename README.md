# CodeVerse

Turns a public GitHub repository into a 3D night city you can fly through.

![The mlflow repository as a city: about 7,000 files in four languages](docs/images/mlflow.webp)

Paste the URL of a public GitHub repo and CodeVerse draws it as a city. Every file is a building, every folder is a district, and cars drive between files that use each other. Click a building to see what it uses, what uses it, and one floor for each of its functions. It runs on your own computer and is a side project, made for fun.

## How to read the city

| In the city | In the code |
|---|---|
| District | A folder |
| Building | A file |
| Width | Lines of code |
| Height | Complexity: how many branches and loops it has |
| Color and shape | Language |
| Car | Drives from a file to one it uses (big cities show a sample of 600) |
| Crowd around a building | How many files use it |
| Dashed route | A dependency that is a good guess, not certain |

## Screenshots

![A Java building with glass walls and named floors](docs/images/petclinic-xray.webp)

A controller in spring-petclinic, opened up: one floor per function, taller when it is more complex.

![A city with a blue half and a green half](docs/images/fastapi.webp)

full-stack-fastapi-template: the TypeScript frontend in blue, the Python backend in green.

## Run it

You need [Node.js](https://nodejs.org) 22.18 or newer (22 or 24 LTS), Git, and a browser with WebGL 2. Tested on Linux.

```sh
git clone https://github.com/samueldervishii/codecity.git
cd codecity
npm install
npm run dev
```

Open the address that Vite prints, normally http://127.0.0.1:5173, and paste a repo URL. The API uses port 8787; if that is taken, start with `PORT=8788 npm run dev`.

Big repos need a decent graphics card. mlflow has almost 7,000 buildings and will make a weak or hot card struggle; start with something like `https://github.com/spring-projects/spring-petclinic`.

To check the code: `npm run typecheck` and `npm test`.

## Languages

| Language | Dependencies | Routes it finds | HTTP calls it finds |
|---|---|---|---|
| TypeScript, JavaScript | imports, `require`, path aliases, workspaces | Express, Fastify, NestJS | `fetch`, axios, generated clients |
| Python | imports, src layouts, several packages in one repo | FastAPI, Flask | requests, httpx |
| Java | imports, same package, Maven and Gradle modules, injection | Spring | none yet |

Source files in other languages appear as gray buildings without connections.

### What it misses

- **All languages:** anything decided at run time, such as an import whose name is computed. Generated, vendored and very large files are skipped. Route prefixes added in another file are not joined to the routes yet.
- **TypeScript and JavaScript:** URLs passed through your own `fetch` wrapper, and file-based routes such as those of Next.js.
- **Python:** Django routes, and calls made with test clients.
- **Java:** types that are used but never written, as in `owner.getPet().getName()`; setter and `@Bean` injection; custom controller annotations and JAX-RS routes; HTTP calls; Kotlin.

Imports that could not be followed are listed in the panel.

## How it works

1. The server makes a shallow, bare clone in a temporary folder and deletes it afterwards.
2. tree-sitter parses each file, and one adapter per language reads its imports, functions, routes and calls.
3. A linker turns these into a graph of files. Each connection keeps its line number and whether it is confirmed or inferred.
4. The graph is cached as JSON for each repo and commit, in `.cache`.
5. The browser lays out districts, roads and traffic from the graph, and draws them with React Three Fiber.

CodeVerse never runs, builds or installs the code it analyzes. It only reads it as text.

## What's next

- A lighter mode for the graphics card
- Search that flies to a file
- Language filters and a legend
- Bridges from frontend calls to the backend routes they reach
- Several repos in one country

## License

[MIT](LICENSE)

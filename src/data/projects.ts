import ganModel from '../../gan-model.json';

export interface ProjectSummary {
  slug: string;
  name: string;
  tech: string;
  desc: string;
}

export const GAN_WEIGHTS_URL = `/assets/models/gan-generator-weights-${ganModel.sha256.slice(0, 16)}.json`;

export const PROJECTS: ProjectSummary[] = [
  {
    slug: 'sysgraph',
    name: 'SysGraph',
    tech: 'TypeScript · WebGL2 · Tree-sitter · MCP',
    desc: 'I built a VS Code extension that maps software architecture. Explore this portfolio and SysGraph itself.',
  },
  {
    slug: 'collision-lab',
    name: 'Collision Lab',
    tech: 'PyTorch · TypeScript · robot simulation',
    desc: 'Edit an arena, collect random walks, compare collision predictors, and use a trained model to steer toward goals.',
  },
  {
    slug: 'gan-mnist',
    name: 'GAN MNIST Generator',
    tech: 'PyTorch · JavaScript · neural networks',
    desc: 'A trained generative adversarial network, reconstructed in the browser.',
  },
  {
    slug: 'research-agent',
    name: 'Research Verifier Agent',
    tech: 'Vertex AI · Tavily · Cyclic State Graph · Cloudflare Workers',
    desc: 'Multi-round search, gap synthesis, APA7 report generation, and claim-by-claim citation validation with self-correcting feedback loops.',
  },
  {
    slug: 'binary-fuzzer',
    name: 'Mutation-Based Binary Fuzzer',
    tech: 'Python · JavaScript · systems testing',
    desc: 'Deterministic binary mutations, crash discovery, and reproducible results.',
  },
  {
    slug: 'steganography',
    name: 'Image Steganography',
    tech: 'C# · JavaScript · image processing',
    desc: 'Hide and recover text in images, locally in your browser.',
  },
];

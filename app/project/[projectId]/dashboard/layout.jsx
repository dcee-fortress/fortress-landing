import GrovePersistenceInit from "@/components/project/GrovePersistenceInit"
import { ProjectDataProvider } from "@/components/project/ProjectDataProvider"
import ValuationsRouteGate from "@/components/project/ValuationsRouteGate"

export default function ProjectDashboardLayout({ children }) {
  return (
    <ProjectDataProvider>
      <GrovePersistenceInit />
      <ValuationsRouteGate>{children}</ValuationsRouteGate>
    </ProjectDataProvider>
  )
}

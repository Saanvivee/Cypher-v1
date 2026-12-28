import AppLayout from "../components/layout/AppLayout";
import RecordsTable from "../components/product/RecordsTable";
import { useWorkspaceRecords } from "../hooks/useWorkspaceRecords";

export default function ClaimsPage() {
  const data = useWorkspaceRecords();
  return <AppLayout><div className="product-heading"><div><p className="product-eyebrow">Workspace</p><h1>Claims</h1>
    <p>Search recorded claim conversations and inspect their context.</p></div></div>
    <RecordsTable {...data} title="Claim records"/>
  </AppLayout>;
}
